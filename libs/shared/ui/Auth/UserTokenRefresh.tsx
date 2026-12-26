"use client";
import { st } from "@libs/shared/client";

import { TokenRefresh } from "./TokenRefresh";

export const UserTokenRefresh = () => <TokenRefresh scope="user" onRefresh={() => st.do.refreshUserSession()} />;
