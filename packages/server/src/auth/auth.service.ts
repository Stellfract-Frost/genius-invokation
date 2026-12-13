// Copyright (C) 2024-2025 Guyutongxue
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as
// published by the Free Software Foundation, either version 3 of the
// License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import console from "node:console";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { dbService, usersService } from "../services";
import { users } from "../db/schema";
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "../errors";
import { sign } from "hono/jwt";
import axios from "axios";

export const CODE_EXCHANGE_URL =
  process.env.GH_CODE_EXCHANGE_URL ||
  `https://github.com/login/oauth/access_token`;
export const GET_USER_API_URL =
  process.env.GH_GET_USER_API_URL || `https://api.github.com/user`;

// 365 days — combined with silent refresh on revisit so remembered devices stay signed in.
const USER_JWT_TTL_SECONDS = 365 * 24 * 60 * 60;
const GUEST_JWT_TTL_SECONDS = 42 * 24 * 60 * 60;
const SCRYPT_KEYLEN = 64;

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== SCRYPT_KEYLEN) {
    return false;
  }
  const derived = await scryptAsync(password, salt);
  return timingSafeEqual(derived, expected);
}

function normalizeUsername(raw: string): { trimmed: string; normalized: string } {
  const trimmed = raw.trim();
  const len = [...trimmed].length;
  if (len < 2 || len > 32 || /\s/.test(trimmed)) {
    throw new BadRequestException("INVALID_USERNAME");
  }
  return { trimmed, normalized: trimmed.toLowerCase() };
}

export class AuthService {
  private logger = console;

  private sign(
    payload: { user: number; sub: number | string },
    ttlSeconds = USER_JWT_TTL_SECONDS,
  ) {
    const iat = Math.floor(Date.now() / 1000);
    return sign(
      { ...payload, iat, exp: iat + ttlSeconds },
      process.env.JWT_SECRET!,
      "HS256",
    );
  }

  getAuthConfig() {
    const clientId = process.env.GH_CLIENT_ID?.trim() || "";
    const clientSecret = process.env.GH_CLIENT_SECRET?.trim() || "";
    const githubEnabled = Boolean(clientId && clientSecret);
    return {
      githubEnabled,
      githubClientId: githubEnabled ? clientId : null,
      localEnabled: true,
    };
  }

  private async getGitHubId(code: string) {
    if (!process.env.GH_CLIENT_ID || !process.env.GH_CLIENT_SECRET) {
      throw new ServiceUnavailableException("GitHub OAuth is not configured");
    }
    const response = await axios.post(
      CODE_EXCHANGE_URL,
      {
        client_id: process.env.GH_CLIENT_ID,
        client_secret: process.env.GH_CLIENT_SECRET,
        code,
      },
      {
        headers: {
          Accept: "application/json",
        },
        validateStatus: () => true, // don't throw
      },
    );
    if (response.status >= 400 || !response.data?.access_token) {
      this.logger.error("Code exchange failure");
      this.logger.error(code);
      this.logger.error(response.data);
      throw new UnauthorizedException(
        `code exchange failure: ${response.data?.error_description}`,
      );
    }
    const accessToken = response.data.access_token;
    const userResponse = await axios.get(GET_USER_API_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: `application/vnd.github+json`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      validateStatus: () => true, // don't throw
    });
    if (userResponse.status >= 400) {
      this.logger.error("Get User detail failure");
      this.logger.error(userResponse.data);
      throw new UnauthorizedException(
        `get user detail failure: ${userResponse.data?.message}`,
      );
    }
    return {
      id: userResponse.data.id,
      ghToken: accessToken,
    };
  }

  async login(code: string) {
    const { id, ghToken } = await this.getGitHubId(code);
    await usersService.create(id, ghToken);
    const payload = { user: 1, sub: id };
    return {
      accessToken: await this.sign(payload),
    };
  }

  async registerLocal(username: string, password: string, name?: string) {
    const { trimmed, normalized } = normalizeUsername(username);
    const [existing] = await dbService.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, normalized))
      .limit(1);
    if (existing) {
      throw new ConflictException("USERNAME_TAKEN");
    }
    const passwordHash = await hashPassword(password);
    const displayName = name?.trim() || trimmed;
    let created: { id: number } | undefined;
    try {
      [created] = await dbService.db
        .insert(users)
        .values({
          id: sql<number>`nextval('"local_user_id_seq"')::int`,
          username: normalized,
          passwordHash,
          name: displayName,
        })
        .returning({ id: users.id });
    } catch (err: unknown) {
      const cause = (err as { cause?: { code?: string }; code?: string })
        ?.cause;
      if (cause?.code === "23505" || (err as { code?: string })?.code === "23505") {
        throw new ConflictException("USERNAME_TAKEN");
      }
      throw err;
    }
    const payload = { user: 1, sub: created!.id };
    return {
      accessToken: await this.sign(payload),
    };
  }

  async loginLocal(username: string, password: string) {
    const trimmed = username.trim();
    if (!trimmed) {
      throw new UnauthorizedException("INVALID_CREDENTIALS");
    }
    const normalized = trimmed.toLowerCase();
    const [user] = await dbService.db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.username, normalized))
      .limit(1);
    if (!user?.passwordHash) {
      throw new UnauthorizedException("INVALID_CREDENTIALS");
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException("INVALID_CREDENTIALS");
    }
    const payload = { user: 1, sub: user.id };
    return {
      accessToken: await this.sign(payload),
    };
  }

  async refreshUserToken(userId: number) {
    const [existing] = await dbService.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!existing) {
      throw new UnauthorizedException("USER_NOT_FOUND");
    }
    return {
      accessToken: await this.sign({ user: 1, sub: userId }),
    };
  }

  async signGuest(playerId: string) {
    const payload = { user: 0, sub: playerId };
    return await this.sign(payload, GUEST_JWT_TTL_SECONDS);
  }
}
