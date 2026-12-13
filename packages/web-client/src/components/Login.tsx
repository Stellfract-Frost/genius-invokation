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

import { createResource, createSignal, Show } from "solid-js";
import axios from "axios";
import { GITHUB_AUTH_REDIRECT_URL } from "../config";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { getErrorMessage } from "../utils";

interface AuthConfigResponse {
  githubEnabled: boolean;
  githubClientId: string | null;
  localEnabled: boolean;
}

export function Login() {
  const REDIRECT_URL = encodeURIComponent(GITHUB_AUTH_REDIRECT_URL);
  const { loginGuest, loginLocal, registerLocal } = useAuth();
  const { t } = useI18n();

  const [authConfig] = createResource<AuthConfigResponse>(() =>
    axios
      .get<AuthConfigResponse>("auth/config")
      .then((res) => res.data)
      .catch(() => ({
        githubEnabled: false,
        githubClientId: null,
        localEnabled: true,
      })),
  );

  const [mode, setMode] = createSignal<"login" | "register">("login");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [confirmPassword, setConfirmPassword] = createSignal("");
  const [nickname, setNickname] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal("");

  const showGuestHint = () => {
    window.alert(t("guestModeHint"));
  };

  const [guestNameValid, setGuestNameValid] = createSignal(false);

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setErrorMsg("");
  };

  const mapAuthError = (err: unknown): string => {
    const raw = getErrorMessage(err);
    if (raw === "USERNAME_TAKEN") return t("authErrorUsernameTaken");
    if (raw === "INVALID_CREDENTIALS") return t("authErrorInvalidCredentials");
    if (raw === "INVALID_USERNAME") return t("authErrorInvalidUsername");
    return raw;
  };

  const submitLocalAuth = async (e: SubmitEvent) => {
    e.preventDefault();
    if (submitting()) return;
    setErrorMsg("");

    const trimmedUser = username().trim();
    const userLen = [...trimmedUser].length;
    if (userLen < 2 || userLen > 32 || /\s/.test(trimmedUser)) {
      setErrorMsg(t("authErrorInvalidUsername"));
      return;
    }
    const pwd = password();
    if (mode() === "register") {
      if ([...pwd].length < 6) {
        setErrorMsg(t("authErrorPasswordTooShort"));
        return;
      }
      if (pwd !== confirmPassword()) {
        setErrorMsg(t("authErrorPasswordMismatch"));
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode() === "register") {
        await registerLocal(trimmedUser, pwd, nickname().trim() || undefined);
      } else {
        await loginLocal(trimmedUser, pwd);
      }
    } catch (err) {
      setErrorMsg(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const githubEnabled = () =>
    Boolean(authConfig()?.githubEnabled && authConfig()?.githubClientId);

  const githubLogin = () => {
    const clientId = authConfig()?.githubClientId;
    if (!clientId) {
      return;
    }
    const popup = window.open(
      `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${REDIRECT_URL}`,
      "githubOAuth",
      "popup,width=600,height=700",
    );
    if (!popup) {
      window.alert(t("allowPopup"));
      return;
    }
    window.githubOAuthPopup = popup;
  };

  const guestLogin = async (e: SubmitEvent) => {
    e.preventDefault();
    const form = new FormData(e.target as HTMLFormElement);
    const name = form.get("guestName") as string;
    loginGuest(name);
  };

  return (
    <div class="w-84 max-w-full flex flex-col items-stretch text-base my-6 gap-6">
      <div class="flex flex-col gap-3 rounded-xl border border-gray-200 p-4 shadow-sm bg-white">
        <div class="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
          <button
            type="button"
            class={`py-1.5 rounded-md text-sm font-medium transition-colors ${
              mode() === "login"
                ? "bg-white text-gray-900 shadow-sm"
                : "text-gray-500 hover:text-gray-700"
            }`}
            onClick={() => switchMode("login")}
          >
            {t("accountLoginTab")}
          </button>
          <button
            type="button"
            class={`py-1.5 rounded-md text-sm font-medium transition-colors ${
              mode() === "register"
                ? "bg-white text-gray-900 shadow-sm"
                : "text-gray-500 hover:text-gray-700"
            }`}
            onClick={() => switchMode("register")}
          >
            {t("accountRegisterTab")}
          </button>
        </div>
        <form class="flex flex-col gap-2.5" onSubmit={submitLocalAuth}>
          <input
            type="text"
            class="input input-solid h-9 text-sm"
            name="username"
            autocomplete="username"
            maxLength={32}
            placeholder={t("usernamePlaceholder")}
            value={username()}
            onInput={(e) => setUsername(e.currentTarget.value)}
            required
          />
          <input
            type="password"
            class="input input-solid h-9 text-sm"
            name="password"
            autocomplete={mode() === "login" ? "current-password" : "new-password"}
            maxLength={128}
            placeholder={t("passwordPlaceholder")}
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
            required
          />
          <Show when={mode() === "register"}>
            <input
              type="password"
              class="input input-solid h-9 text-sm"
              name="confirmPassword"
              autocomplete="new-password"
              maxLength={128}
              placeholder={t("confirmPasswordPlaceholder")}
              value={confirmPassword()}
              onInput={(e) => setConfirmPassword(e.currentTarget.value)}
              required
            />
            <input
              type="text"
              class="input input-solid h-9 text-sm"
              name="nickname"
              maxLength={64}
              placeholder={t("nicknameOptionalPlaceholder")}
              value={nickname()}
              onInput={(e) => setNickname(e.currentTarget.value)}
            />
          </Show>
          <Show when={errorMsg()}>
            <p class="text-xs text-red-500 leading-relaxed">{errorMsg()}</p>
          </Show>
          <button
            type="submit"
            class="btn btn-solid-blue h-9 text-sm font-medium mt-1"
            disabled={submitting()}
          >
            <span>
              {submitting()
                ? t("submittingAction")
                : mode() === "login"
                  ? t("loginAction")
                  : t("registerAction")}
            </span>
          </button>
          <p class="text-xs text-gray-400 text-center">
            {t("rememberDeviceHint")}
          </p>
        </form>
      </div>

      <div class="flex flex-col gap-1.5">
        <button
          type="button"
          class="flex flex-row gap-2 btn btn-solid-black h-10 text-sm"
          disabled={!githubEnabled()}
          onClick={githubLogin}
        >
          <i class="block i-mdi-github text-lg" />
          <span>{t("recommendGithubLogin")}</span>
        </button>
        <Show when={!authConfig.loading && !githubEnabled()}>
          <p class="text-xs text-gray-400 text-center">
            {t("githubLoginNotConfigured")}
          </p>
        </Show>
      </div>

      <hr />
      <div class="flex flex-col gap-1">
        <p class="text-gray-500 text-sm">
          {t("continueAsGuest")}{" "}
          <span class="text-blue-400 cursor-pointer" onClick={showGuestHint}>
            {t("guestIdentity")}
          </span>{" "}
          {t("continueSuffix")}
        </p>
        <form class="flex flex-row items-stretch" onSubmit={guestLogin}>
          <input
            type="text"
            class="input input-solid rounded-r-0 b-r-0 h-9 text-4"
            name="guestName"
            maxLength={64}
            placeholder={t("guestNamePlaceholder")}
            pattern=".*[^\s].*"
            onInput={(e) => setGuestNameValid(e.target.checkValidity())}
            required
          />
          <button
            type="submit"
            class="flex-shrink-0 btn btn-solid rounded-l-0 h-9 text-4"
            disabled={!guestNameValid()}
          >
            <span>{t("confirm")}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
