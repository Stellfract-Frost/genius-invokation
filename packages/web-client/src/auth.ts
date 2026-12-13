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

import { Accessor, createResource } from "solid-js";
import { GuestInfo, useGuestInfo } from "./guest";
import axios from "axios";
import { EMPTY_IMAGE, getGithubAvatarUrl, getRandomAvatar } from "./utils";

export interface UserInfo {
  type: "user";
  id: number;
  login: string;
  name: string;
  avatarUrl?: string | null;
  chessboardColor: string | null;
  authType?: "github" | "local";
}

const NOT_LOGIN = {
  type: "notLogin",
  name: "",
  id: null,
  avatarUrl: null,
  chessboardColor: null,
} as const;

type NotLogin = typeof NOT_LOGIN;

type AuthStatus = UserInfo | GuestInfo | NotLogin;

export interface UpdateInfoPatch {
  name?: string;
  avatarUrl?: string | null;
  chessboardColor?: string | null;
}

export interface Auth {
  readonly status: Accessor<AuthStatus>;
  readonly loading: Accessor<boolean>;
  readonly error: Accessor<any>;
  readonly refresh: () => Promise<void>;
  readonly completeTokenLogin: (token: string) => Promise<void>;
  readonly loginLocal: (username: string, password: string) => Promise<void>;
  readonly registerLocal: (
    username: string,
    password: string,
    name?: string,
  ) => Promise<void>;
  readonly loginGuest: (name: string) => void;
  readonly setGuestId: (id: string) => void;
  readonly avatarUrl: () => string;
  readonly updateInfo: (patch: UpdateInfoPatch) => Promise<void>;
  readonly logout: () => Promise<void>;
}

let sessionRefreshed = false;
function refreshSessionTokenOnce() {
  if (sessionRefreshed || !localStorage.getItem("accessToken")) {
    return;
  }
  sessionRefreshed = true;
  axios
    .post<{ accessToken: string }>("auth/refresh")
    .then(({ data }) => {
      if (data?.accessToken) {
        localStorage.setItem("accessToken", data.accessToken);
      }
    })
    .catch(() => {
      // Best-effort sliding renewal; ignore transient network failures.
    });
}

const [user, { refetch: refetchUser }] = createResource<UserInfo | NotLogin>(
  () =>
    axios.get<UserInfo | null>("users/me").then(({ data }) => {
      if (data) {
        refreshSessionTokenOnce();
        return {
          ...data,
          type: "user",
          name: data.name ?? data.login,
        };
      }
      if (localStorage.getItem("accessToken")) {
        localStorage.removeItem("accessToken");
      }
      return NOT_LOGIN;
    }),
  {
    initialValue: NOT_LOGIN,
  },
);

const updateUserInfo = async (newInfo: UpdateInfoPatch) => {
  await axios.patch("users/me", newInfo);
};

export const useAuth = (): Auth => {
  const [guestInfo, setGuestInfo] = useGuestInfo();
  const completeTokenLogin = async (token: string) => {
    localStorage.setItem("accessToken", token);
    sessionRefreshed = true;
    setGuestInfo(null);
    await refetchUser();
  };
  return {
    status: () => {
      return (
        guestInfo() ??
        (user.state === "ready" || user.state === "refreshing"
          ? user()
          : NOT_LOGIN)
      );
    },
    loading: () => guestInfo() === null && user.loading,
    error: () => (guestInfo() === null ? user.error : void 0),
    refresh: async () => {
      await refetchUser();
    },
    completeTokenLogin,
    loginLocal: async (username: string, password: string) => {
      const { data } = await axios.post<{ accessToken: string }>("auth/login", {
        username,
        password,
      });
      await completeTokenLogin(data.accessToken);
    },
    registerLocal: async (username: string, password: string, name?: string) => {
      const payload = name?.trim()
        ? { username, password, name: name.trim() }
        : { username, password };
      const { data } = await axios.post<{ accessToken: string }>(
        "auth/register",
        payload,
      );
      await completeTokenLogin(data.accessToken);
    },
    loginGuest: async (name: string) => {
      setGuestInfo({
        type: "guest",
        name,
        id: null,
        avatarUrl: null,
        chessboardColor: null,
      });
    },
    avatarUrl: () => {
      const guest = guestInfo();
      if (guest) {
        return guest.avatarUrl ?? getRandomAvatar(guest.name);
      } else {
        const u = user();
        if (u.id) {
          if (u.avatarUrl) {
            return u.avatarUrl;
          }
          if (u.id > 0) {
            return getGithubAvatarUrl(u.id);
          }
          return getRandomAvatar(u.name || u.login);
        }
      }
      return EMPTY_IMAGE;
    },
    setGuestId: (id: string) => {
      setGuestInfo(
        (oldInfo) =>
          oldInfo && {
            ...oldInfo,
            id,
          },
      );
    },
    updateInfo: async (patch) => {
      const guest = guestInfo();
      if (guest) {
        setGuestInfo({ ...guest, ...patch });
      } else {
        await updateUserInfo(patch);
        await refetchUser();
      }
    },
    logout: async () => {
      localStorage.removeItem("accessToken");
      sessionRefreshed = false;
      await refetchUser();
      setGuestInfo(null);
    },
  };
};
