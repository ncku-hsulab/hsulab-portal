export interface paths {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/version": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The release this API runs (null in development), for the account menu.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`profile:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PortalVersion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/cli/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Public CLI bootstrap: OIDC issuer, the built-in client ID and the resource indicators to request.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliConfig"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/cli-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description My CLI sign-ins that are still usable, newest first. Each has its scope (full or connect), the enrolled machine it named (if any) and when it was last used.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliSessionList"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/cli-sessions/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Ends one of my CLI sign-ins: its central session, and with it its access and refresh tokens, at once.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliSessionRevoked"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/cli-sessions/{id}/scope": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description Lowers one of my CLI sign-ins to the `connect` scope: it may then only create HsuLab Connect tokens and read its own identity and status. Only downgrades are accepted; a connect-only sign-in cannot be raised again.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CliSessionRescope"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliSession"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/email/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Sends a sign-in code when the account exists. The answer is the same either way, also when this address or account must wait. With Turnstile on, send the token in `X-HsuLab-Challenge` (403 `challenge_required` without one).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 60 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["VerifyEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaRequired"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs this browser out of Portal: the member sign-in and an external person's sign-in, with every app session they opened, end; this browser's push subscriptions of that sign-in are forgotten; every sign-in cookie is cleared.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Starts a sign-in for any identity, after which the browser chooses `email` or `devices`. Nobody is asked and nothing is mailed yet, and the answer never says whether the account exists. With Turnstile on, send the token in `X-HsuLab-Challenge` (403 `challenge_required` without one).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInStarted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/requests/{id}/devices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 用其他裝置核准: asks the account's recent signed-in devices to approve (once). When none can be asked, the email code is sent instead. The same answer for every identity: the number's new expiry.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInDevicesAsked"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/requests/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The request's state for the browser that started it, waiting up to `wait` seconds (default 25) for a change. `approved` signs this browser in (once).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 600 次（每個來源 IP）
         */
        get: {
            parameters: {
                query?: {
                    wait?: number | null;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInRequestState"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/requests/{id}/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 寄送驗證碼 (also 重新寄送, and 改用驗證碼 while devices are asked): mails the code and stops asking the devices. Works for 15 minutes after the start; the account's own cooldown and daily quota apply. The same answer for every identity.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Open sign-in requests this device may approve. Pages read it on open, after a realtime reconnect or resync, and poll it while the stream is down.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            requests: components["schemas"]["SignInApprovalRequest"][];
                        };
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInApprovalRequest"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Passkey options for approving, once the right number was tapped. A wrong number ends the request (`mismatch`).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每分鐘 10 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInApprovalNumber"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInApprovalAssertion"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}/deny": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/security/device-approval": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceApprovalSetting"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /**
         * @description 用其他裝置核准登入 on or off for the account. Needs a recent sign-in.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        enabled: boolean;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceApprovalSetting"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/current/sign-in-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description 這台接收登入請求: whether sign-in requests may come to this device.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInRequestsSwitch"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceApprovalSetting"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/{id}/sign-in-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description 接收登入請求 for one of my signed-in devices. Turning it on for another device needs a recent identity check (403 `recent_login_required`); turning it off applies at once. 404 for a session that is not mine, ended, or can never approve (recovery-only, automation key).
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInRequestsSwitch"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInRequestsSwitch"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/passkey/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs in with a Passkey. With `sessionKey`, the same assertion also authorizes this browser's session key (hsulab-connect PROTOCOL §12.3.2): the challenge it signs is base64url(SHA-256(the document's bytes)) and the document's `nonce` is the issued challenge. 400 `invalid_session_key` when the document is not canonical, names another challenge, is not issued within 2 minutes of now, outlives 30 days or the session, or has a bad key; 400 `passkey_cannot_sign` when this Passkey cannot sign Connect documents (sign in without `sessionKey`).
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyAssertion"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/mfa/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["MfaVerify"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/oauth/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthProvider"][];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/oauth/{provider}/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    provider: "github" | "discord";
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartOAuth"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthRedirect"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`profile:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Me"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`profile:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Session"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/revoke-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/username": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChangeUsername"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/username": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChangeUsername"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangePending"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Needs a recent sign-in. Sends a code to the new address; nothing changes until it is verified.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每 10 分鐘 30 次（每個來源 IP）；每 10 分鐘 600 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EmailChangeRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangeStarted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                502: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每 10 分鐘 30 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        code: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangePending"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Administrators, with a recent sign-in. Mails a confirmation link to the new address; the change applies only when the recipient confirms.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EmailChangeRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangeStarted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                502: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/email-change/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description What a confirmation link would change. Reads only; the token is the credential and cookies are not needed.
         *
         *     **呼叫方式**：不需登入　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EmailChangeLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangeLinkPreview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/email-change/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Applies an administrator's email change with its one-time link token.
         *
         *     **呼叫方式**：不需登入　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EmailChangeLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/client-errors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        route: "/mailbox" | "/account" | "/account/notifications" | "/nas" | "/notifications" | "/announcements" | "/security" | "/security/passkeys" | "/security/authenticator" | "/security/linked" | "/security/sessions" | "/security/cli-sessions" | "/security/tokens" | "/security/apps" | "/admin/users" | "/admin/administrators" | "/admin/apps" | "/admin/routes" | "/admin/mailboxes" | "/admin/system" | "/admin/nas" | "/admin/tokens" | "/admin/sync" | "/status" | "/cli" | "/cli/devices" | "/admin/audit" | "/admin/notifications" | "/connect" | "/security/devices" | "/" | "/services/apps" | "/services/routes" | "/admin" | "/admin/connect";
                        /** @enum {string} */
                        code: "chunk_fetch_failed" | "syntax_error" | "uninitialized_binding" | "undefined_reference" | "render_failed";
                        /** @enum {string} */
                        errorName: "Error" | "TypeError" | "ReferenceError" | "SyntaxError" | "other";
                        build: string | null;
                        asset: string | null;
                        online: boolean;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/client-diagnostics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A slow or stalled request seen by the dashboard (at most 20 a minute per person), kept in the audit log as dashboard.slow_request.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ClientSlowRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Passkey"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RenamePasskey"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Passkey"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/passkeys/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Removes a Passkey. It ends its sign-in at once, and HsuLab Connect accepts nothing new it signs. What it signed before stands until it is revoked in Connect, before or after this call. A removed chain root still names the caller's chain, so machines stay connected.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Passkey"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/{id}/chain-link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs the device link that adds this Passkey to the caller's own HsuLab Connect chain, with Portal's member key. `payload` is the link Connect drafted (base64url of its canonical bytes); it must name the caller, add exactly this Passkey and do nothing else. Send the signature to Connect in the link's envelope. 503 `member_key_not_configured`: a device that already signs has to approve the Passkey.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyChainLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyChainLinkResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/identities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LinkedIdentity"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/identities/{provider}/unlink": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    provider: "github" | "discord";
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/app-consents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppConsent"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/app-consents/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaStatus"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/totp/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TotpSetup"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/totp/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TotpCode"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecoveryCodes"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/totp/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/recovery-codes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecoveryCodes"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthStatus"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthPasskeyOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/passkey/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 確認是你本人 with a Passkey. With `sessionKey`, the same assertion also re-binds this browser's session key (hsulab-connect PROTOCOL §12.3.2); its `expiresAt` may not outlive this session (`sessionExpiresAt` of the options). The re-bind is optional: when the document names this challenge but is refused, or the Passkey cannot sign, re-verification still succeeds with `sessionKeyBound: false`. `invalid_session_key` only when the document does not name this challenge.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyAssertion"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/email/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                502: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ReauthEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/mfa/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ReauthMfa"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/personal-prefix": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`profile:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefix"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PersonalPrefixChange"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/personal-prefix/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`profile:read`）　**限流**：不限 */
        get: {
            parameters: {
                query: {
                    /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
                    prefix: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixPreview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/personal-prefix": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefix"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PersonalPrefixChange"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/users/{id}/personal-prefix/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query: {
                    /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
                    prefix: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixPreview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/personal-prefixes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixOverview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/personal-prefixes/{prefix}/release": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
                    prefix: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRoutesOverview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates the route and its Portal entry; it takes effect at once (the answer comes after the gateway configuration that contains it is signed, see `receipt`). New routes default to the WAN ingress; while WAN is not set up at a gateway, that gateway reports the route as `wan_disabled` instead of refusing anything else. A route to a HsuLab Connect machine service is saved before the machine confirms that the service is public (or before Portal knows the machine): it answers `status: waiting_machine` and goes live by itself when Connect reports the machine's signed policy. Only the machine's owner and administrators may attach (`machine_owner_required`). Whoever creates the route owns its app and, unless an administrator picks LAB or INFRA, it lives under their username (MEMBER), administrators included; an administrator may change the zone and owner later.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AppRouteInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayConfigInvalid"] | components["schemas"]["CustomHostDnsProblem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/custom-host-check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Checks a custom domain before saving it (重新檢查): the same rules a save applies (format, reserved hosts, lab domains for administrators only, not taken by another route), then whether public DNS resolves it to exactly `wanAddress`. Changes nothing.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：每分鐘 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CustomHostCheckInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CustomHostCheck"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * @description Changes the fields sent; the change takes effect at once. With an older `expectedRevision` the save still goes through when nobody changed the same fields since (fields sent unchanged are ignored); otherwise 409 names the fields and who changed them. 422 when the gateway configuration would become invalid, or (`custom_host_dns`) when a new custom domain does not resolve to `wanAddress` yet; nothing is saved then.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateAppRoute"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteConflict"] | components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayConfigInvalid"] | components["schemas"]["CustomHostDnsProblem"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes the route and its entry. A linked sign-in app stays (unlinked) unless deleteSso is set; deleting it needs the right to manage that app too. Like every change it takes effect at once.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DeleteAppRoute"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteDeleted"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/heartbeat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Keeps a leased route alive and records when its computer was last seen. A TEMPORARY lease is extended to 120 s from now. 410 means the route was deleted (on the web, by a CLI, or because its lease expired), so the caller must stop rather than create it again; 409 not_leased means it is no longer leased.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteLease"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteGone"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/networks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpstreamNetworkInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UpstreamNetwork"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/networks/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What removing this approved network changes. Nothing changes.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UpstreamNetworkDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/networks/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Removes an approved network, never refused while routes use it: routes no other network covers stay saved but are left out of the gateway configuration (sync status network_not_approved), as GET …/deletion lists.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UpstreamNetworkRemoved"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @deprecated
         * @description Deprecated no-op, kept so older CLIs keep working: every route change takes effect when it is saved. Answers with the current configuration version (compiling first when a deployment setting changed).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PublishGatewayConfig"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublishedGatewayConfig"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway-agent/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Deprecated, kept for one release: the latest configuration in format 1 for agents of the previous release. Current agents follow `/api/v1/gateway-agent/stream`.
         *
         *     **呼叫方式**：閘道代理　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    /** @description The version the agent has applied. When it is exactly the latest, the reply is 204. */
                    after?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayAgentConfig"];
                    };
                };
                /** @description Nothing published yet, or the latest version equals `after` */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway-agent/report": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：閘道代理　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["GatewayAgentReport"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/probe": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Queues a reachability check of an upstream (validated like a route upstream) for every online gateway. Limited to 10 per minute per person and 60 per minute in all.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["GatewayProbeInput"];
                };
            };
            responses: {
                /** @description Queued */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayProbeAccepted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayProbeRateLimited"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/probe/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description A probe's results; only the person who queued it, or an administrator.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayProbe"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The route's revisions, newest first, 20 at a time (up to 50 are kept, for 180 days).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    /** @description `nextCursor` of the previous page: revisions older than this one. */
                    cursor?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteHistory"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/revert": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 復原 and 還原成這個版本: puts the fields changed after `toRevision` back as they were then, as a new revision that takes effect at once. Validated again like any change (networks and blocks may have changed since). 409 when the route is no longer at `expectedRevision`.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RevertAppRoute"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteConflict"] | components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayConfigInvalid"] | components["schemas"]["CustomHostDnsProblem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Where the gateways stand: the newest configuration version and access generation, and what each agent acked. With `since` (a previous `cursor`) it waits up to 20 s for a change and answers 204 when there was none.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    since?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewaySync"];
                    };
                };
                /** @description Nothing changed while waiting */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteServiceTokens"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates a service token for this route; the secret is shown once.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewRouteServiceToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    tokenId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 立即撤銷舊密鑰: after 輪替, the old secret stops working now. 404 when there is no old secret still working.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    tokenId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    tokenId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description What the gateway would decide for this person, path and method right now, with the reasons in order. Uses the same rule matcher as the gateway.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AccessPreviewInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessPreview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/sessions/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 「登出所有人」: ends every member and external person's session on this app at once; they sign in again on the next visit.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteSessionsRevoked"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/externals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /**
         * @description External people's sign-in settings for the route; the stay is at most 30 days.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ExternalSettings"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/externals/patterns": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Adds an allow or deny rule: `*@example.edu`, `*@*.example.edu` or one address. `*@*` and single-label domains are refused.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        effect: "ALLOW" | "DENY";
                        pattern: string;
                        note?: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/externals/patterns/{patternId}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    patternId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The guest list: everyone admitted, by invitation, approval, pattern or by hand.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    status?: "all" | "active" | "expiring" | "expired" | "revoked";
                    q?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Adds people to the guest list, or invites them (`notify`: an email with the app's address). Someone already listed keeps their entry; a revoked one stays revoked until restored.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：每小時 20 次（每人）；每天 50 次（每個自架服務）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AddRouteGuests"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestsAdded"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateRouteGuest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Revokes the guest: signed out at once, and kept as a denial (a pattern cannot let them back in).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Lets a revoked guest in again.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/sessions/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs the guest out of this app on every device.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Removes the entry (and its sessions). A pattern may let the person in again; revoke to keep them out.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessRequestList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-requests/{requestId}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Adds the person to the guest list and emails them the app's address.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    requestId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: date-time */
                        expiresAt?: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-requests/{requestId}/decline": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Declines; the person may ask again after 7 days.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    requestId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting this app removes and what stays. Nothing changes.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes the app with everything GET …/deletion lists. A route-backed app's route is deleted too, which takes effect at once like every route change.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDeleted"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/sso": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Links an OIDC/SAML app to the route so both are one catalog entry. The app keeps its client and sign-in roles; it is no longer listed on its own.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RouteSsoLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/sso/unlink": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Separates the route and its sign-in app again; the app keeps its client and appears on its own.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/directory-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DirectorySettings"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DirectorySettings"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DirectorySettings"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DirectoryApplication"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/favorite": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["FavoriteApplication"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/opened": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/tab-bar": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TabBarUpdate"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TabBar"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting this account removes, hands to the 管理員 role and keeps. Nothing changes. Administrators only.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes the account with everything GET …/deletion lists; never refused for what the account holds. Administrators only, with a recent identity check (403 recent_login_required). An administrator cannot delete their own account (409 cannot_delete_self), nor the last administrator (409 last_admin). The NAS account is deleted in the background.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserDeleted"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/invitation": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每小時 20 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Accounts, 50 per page. Filters combine; `total` counts every matching account. With `sort=name` or `oldest` the cursor still pages through the same order.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    query?: string;
                    before?: string;
                    status?: "PENDING" | "ACTIVE" | "DISABLED";
                    role?: string;
                    passkey?: "yes" | "no";
                    sort?: "newest" | "oldest" | "name";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserPage"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每小時 20 次（每人）；每小時 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateUser"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedUser"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每小時 120 次（每人） */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateUser"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/cli/automation/challenge": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A sign-in challenge for an automation test account's key (60 seconds). The answer is the same for an unknown account or key. Sign the `hsulab.automation-login/1` document and redeem it with the `urn:hsulab:params:oauth:grant-type:automation-key` grant.
         *
         *     **呼叫方式**：不需登入　**限流**：每分鐘 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AutomationChallengeRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationChallenge"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Creates an automation test account with its public key. It is ACTIVE at once, has the address `<username>@automation.invalid` (never mailed) and signs in only with the key. An automation test account is never an administrator: the admin role is refused (409 automation_admin_not_allowed).
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateAutomationAccount"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAutomationAccount"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationAccount"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts/{id}/key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description Replaces the account's key. The old key stops at once and the account's sessions end.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AutomationKeyInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationKey"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Revokes the account in one step: it is disabled, its key and every session end, and HsuLab Connect revokes its signing keys when the directory reports it. It cannot be turned back on.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/security": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserSecurity"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/mfa/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每小時 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ResetMfa"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Audit events, newest first, 50 per page (51 returned when more exist). Filters combine. `action` matches the key or any key under it (`auth` matches `auth.passkey`); `actor=system` matches events without an actor; `from` is inclusive and `to` exclusive.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    before?: string;
                    actor?: string | "system";
                    action?: string;
                    targetType?: string;
                    targetId?: string;
                    subject?: string;
                    from?: string;
                    to?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuditEvent"][];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ServiceStatus"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status/waf/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    group?: "site" | "country" | "rule";
                    country?: string;
                    event?: string;
                    before?: string;
                    action?: "block" | "observe";
                    site?: string;
                    rule?: string;
                    ref?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WafEvents"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status/waf": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WafStatus"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        mode: "protect" | "monitor" | "custom";
                        revision: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WafMode"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status/waf/policy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WafPolicy"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["WafEdit"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WafPolicy"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/network": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`status:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NetworkStatus"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/internal/probe-targets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Prometheus http_sd target list. Requires `Authorization: Bearer PROBE_SD_TOKEN`; 404 when no token is configured.
         *
         *     **呼叫方式**：閘道代理　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProbeTargets"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/monitoring": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Uptime and response time of every probed service, for members and administrators. Members see public addresses only.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`status:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ServiceMonitoring"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/incidents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Outages of every probed service in the last 30 days, newest first; for members and administrators.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`status:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["IncidentLog"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status/cluster": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Node, workload and volume figures over the last 24 hours; administrators only (node, namespace and pod names are internal).
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ClusterDetail"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status/backups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description When each backup CronJob last succeeded (kube-state-metrics, the series the backup alerts read); administrators only.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BackupStatus"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/monitoring/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description One service over a range; for members and administrators.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`status:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    range?: "24h" | "7d" | "30d";
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ServiceDetail"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync-jobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SyncJob"][];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SyncOverview"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync/github/people": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GithubPeople"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync/{provider}/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    provider: "github" | "cloudflare";
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SyncStarted"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    /** @description 我的應用: only the entries the signed-in person owns, themselves or through a role they hold; a route's sign-in app is part of the route's entry and not listed on its own. Without it administrators get every app and members the ones they own. */
                    owner?: "me";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminApplication"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates an app. Whoever creates it owns it, administrators too; its owner or an administrator hands it on later (`owner` in `PATCH /api/v1/admin/apps/{id}`).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateApplication"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Application"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/owner-candidates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Who the app may be handed to (its owner or an administrator asks): active accounts that can use lab services, matched by name or username, at most 20; and the roles that may own it, matched by name (administrators: the admin role, listed first, and every team role; others: the team roles they hold).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    query?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppOwnerCandidates"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-categories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The shared category list for bookmarks, SSO apps and routes. Members get the categories they see in the directory plus those of their own apps.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationCategories"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/enable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：每小時 120 次（每人） */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateApplication"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminApplication"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/position": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description Places the app in its 「應用」 page section (its category, 成員的應用 or 未分類) and renumbers that section 10, 20, 30… in one transaction, so the order holds whatever the names. Whoever manages the app may place it; the other apps only change order.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AppPosition"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Team roles (newest first), then the fixed system roles.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Roles"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates a team role. Its key is generated (`team:` and 8 hex digits) and never changes; the name may.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RoleInput"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Role"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description A role with its members and the apps it owns.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RoleDetail"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * @description Renames a team role (its key stays).
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 120 次（每人）
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RoleInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Puts a person in a team role. Takes effect on their next request: apps the role owns, routes limited to it.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RoleMemberInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/members/{userId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * @description Takes a person out of a team role; managing its apps ends at once.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    userId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting a team role changes: its members lose it; apps it owns go to the admin role (管理員); it leaves the access, directory, mailbox and link rules that name it (a route limited to it alone then admits no members until roles are chosen again).
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RoleDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes a team role, as GET …/deletion describes. Never refused for what uses it; system roles cannot be deleted.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationLinkInput"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateApplicationLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/order": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationLinkOrder"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"][];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 10 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationSsoWrite"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso/secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSsoSecret"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/nas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasOverview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasStatus"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/folders": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasFolders"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/machine-accounts/{machineId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The caller's own accounts on a HsuLab Connect machine that Portal manages. Empty for any other machine, known or not, and when the caller has no active account there. `folders` is null when the machine does not answer.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人）
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    machineId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MachineAccounts"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password-strength": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        password: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasPasswordStrength"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NasPasswordChange"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasAccount"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/vault/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasVaultOptions"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/vault": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                        version: number;
                        sealed: components["schemas"]["NasPasswordSealed"];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/reveal/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasVaultOptions"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/reveal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 12 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasPasswordSealed"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/onboarding": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Onboarding"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SaveOnboarding"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Onboarding"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 輪替 one of my route access tokens: a new secret, shown once. The old one keeps working for `overlapHours` (0–24, default 24) so tools can switch over; rotating again ends the older one. Needs a recent identity check.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens/{id}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 立即撤銷舊密鑰: after 輪替, the old secret stops working now (the gateway within about a second). 404 when there is no old secret still working.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewServiceToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AccessTokenLimit"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 輪替 a service token: a new secret, shown once. The old one keeps working for `overlapHours` (0–24, default 24) so apps can switch over; needs a recent sign-in.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 立即撤銷舊密鑰 for a service token: the old secret stops working now. 404 when there is no old secret still working.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description My API tokens (active and ended), newest first.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates an API token; the secret is in the answer only. Needs a recent identity check. 409 `too_many_tokens` at 20 active tokens.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewApiToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedApiToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 輪替: a new secret, shown once. The old one keeps working for `overlapHours` (0–24, default 24) so scripts can switch over; rotating again ends the older one. Needs a recent identity check.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateApiToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedApiToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens/{id}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 立即撤銷舊密鑰: after 輪替, the old secret stops working now instead of at `previousValidUntil`. 404 when there is no old secret still working.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/api-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Everyone's active API tokens and those ended in the last 30 days.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/api-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/challenge": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The Turnstile site key a sign-in page should render, or null when no challenge is needed (off, trusted network, or a browser that signed in before).
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            siteKey: string | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Current and recent blocks (7 days), trusted networks and the limits.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInProtection"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection/blocks/{id}/clear": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 解除: the address or account may try again at once. Audited.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection/networks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Trusts a network: its addresses get no per-address sign-in limits or challenges. Audited.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewTrustedNetwork"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TrustedNetwork"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection/networks/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Stops trusting a network. Audited.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The app this service token belongs to, who may sign in to it, and the token.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDirectoryApp"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me/users/{sub}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description One person by `sub` (the identity header's). 404 when they cannot open the app and it has not seen them in the last 90 days, exactly as for an unknown `sub`.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sub: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppUser"];
                    };
                };
                /** @description Unchanged */
                304: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me/users/lookup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Up to 100 `sub`s and 100 emails in one request (counts as one). Emails match only people in scope.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AppDirectoryLookup"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDirectoryLookupResult"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Everyone who can open the app now, by `sub`, up to 200 at a time. `updatedSince` lists only people whose details changed since then.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    cursor?: string;
                    updatedSince?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDirectoryUsers"];
                    };
                };
                /** @description Unchanged */
                304: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The app's icon, to whoever sees the app in 我的應用 or manages it. Never cached by shared caches.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Private processed icon (128 × 128 WebP) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/links/{linkId}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description An extra link's icon, to whoever sees that link in 我的應用 (a link limited to some roles only to them) or manages the app.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Private processed icon (128 × 128 WebP) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Upload the app's icon: PNG, JPEG or WebP up to 2 MiB, stored as a 128 × 128 WebP. An opaque, roughly square image fills the tile; others keep a margin.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：每分鐘 60 次（每人）；每分鐘 300 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": string;
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/icon/preset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Set the app's icon from 圖示庫: a Hugeicons free glyph centred on a full tile of the chosen colour. Unknown icon names give `unknown_icon`. Shares the upload budget.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：每分鐘 60 次（每人）；每分鐘 300 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationIconPreset"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/icon/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Remove the app's icon; 我的應用 shows its monogram again.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Upload an extra link's icon, with the same formats and limits as an app icon. It shows before the link's label in 我的應用.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：每分鐘 60 次（每人）；每分鐘 300 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": string;
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/icon/preset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Set an extra link's icon from 圖示庫. Unlike an app icon the background may be null: the glyph is then drawn on the link's chip in the chip's text colour or `glyphColor` (the stored image is the glyph on transparency, for clients that only show images).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：每分鐘 60 次（每人）；每分鐘 300 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["LinkIconPreset"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/icon/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Remove an extra link's icon.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/destination": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：每分鐘 60 次（每個來源 IP） */
        get: {
            parameters: {
                query: {
                    returnTo: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInDestination"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/destination/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：每分鐘 60 次（每個來源 IP） */
        get: {
            parameters: {
                query: {
                    returnTo: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The destination app's processed icon */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRoutePlannerOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraft"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ProxyRouteDraftInput"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraft"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:read`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PreviewProxyRouteDraft"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraftPreview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`apps:write`）　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateProxyRouteDraft"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraft"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/mailboxes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailboxAdminOverview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateAdminMailbox"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminMailbox"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/mailboxes/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateAdminMailbox"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminMailbox"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/mail/mailboxes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Mailbox"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        label: string;
                        /** Format: email */
                        address: string;
                        /** @enum {string} */
                        kind: "personal" | "shared";
                        /** Format: uuid */
                        ownerId?: string;
                        members: {
                            /** Format: uuid */
                            userId: string;
                            canManage: boolean;
                        }[];
                    };
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mail/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    mailboxId?: string | "all";
                    folder?: "inbox" | "starred" | "archive" | "trash";
                    query?: string;
                    unreadOnly?: "true" | "false";
                    before?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailPage"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mail/messages/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailMessage"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailDeletePending"];
                    };
                };
                /** @description Permanently deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mail/messages/{id}/state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                        read?: boolean;
                        starred?: boolean;
                        archived?: boolean;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailMessage"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/mail/messages/{id}/trash": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailMessage"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mail/messages/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MailMessage"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mail/messages/{id}/raw": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Private download */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mail/messages/{id}/attachments/{attachmentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    attachmentId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Private download */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    category?: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
                    before?: string;
                    unread?: "true";
                    scope?: "inbox" | "archived";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationInbox"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/unread-count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationUnread"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        ids: string[];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/read-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        category?: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/read-count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    category?: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationReadCount"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Archives the caller's own notifications by ID (封存, reversible): out of the inbox, and their email or push that has not gone out is not sent. IDs of other people's notifications are ignored.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:write`）　**限流**：每分鐘 60 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        ids: string[];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationsArchived"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/unarchive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Moves the caller's own archived notifications back to the inbox.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:write`）　**限流**：每分鐘 60 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        ids: string[];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationsArchived"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/archive-read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Archives every read notification the caller sees in the inbox (封存已讀).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:write`）　**限流**：每分鐘 60 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        category?: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationsArchived"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/notification-log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description 通知紀錄: the caller's own notifications of the last 30 days, newest first, 50 per page, with each channel's result (inbox, push, email).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`notifications:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    topic?: string;
                    channel?: "inbox" | "email" | "push";
                    before?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationLog"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/notification-log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description 管理主控台 › 通知紀錄: everyone's notifications of the last 30 days, newest first, 50 per page, with each channel's result; filters by recipient, topic and channel combine. Administrators only.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    topic?: string;
                    channel?: "inbox" | "email" | "push";
                    before?: string;
                    recipient?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationLog"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/notification-preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationSettings"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SaveNotificationSettings"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationSettings"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/push-subscriptions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PushSubscribe"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PushSubscribed"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/push-subscriptions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        label: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/push-subscriptions/{id}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 5 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/act": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A push notification's action button. Authorized only by the one-time token; cookies are ignored.
         *
         *     **呼叫方式**：通知中的一次性連結　**限流**：每 10 分鐘 30 次（每個來源 IP）；每 10 分鐘 600 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotificationAct"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description OK */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Announcements one may read, pinned first and then newest first (at most 200). `status=expired` lists the expired ones.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    status?: "current" | "expired";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Posts an announcement and notifies its audience. A member posts 5 a day (all members together 60 a day); an administrator 10 an hour and 30 a day, apart from members. Only administrators address everyone (`audience.all`), pin, or send email to everyone (FORCED).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:write`）　**限流**：每天 5 次（每人）；每天 60 次（全站）；每小時 10 次（每人）；每天 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateAnnouncement"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementCreated"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/unread-count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementUnread"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Roles and people one may address, and what this poster may choose.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/reach": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description How many people an audience reaches, and how many of them get email or push.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        audience: components["schemas"]["AnnouncementAudience"];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementReach"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Announcement"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /**
         * @description The author or an administrator deletes it, with its inbox items. Never refused otherwise.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:write`）　**限流**：不限
         */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /**
         * @description The author edits the text, category, maintenance window, expiry and (administrators) the pin. The audience and delivery are fixed once posted; nobody is notified again.
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:write`）　**限流**：不限
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateAnnouncement"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/announcements/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting takes with it (recipients' inbox items, unsent deliveries).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementDeletion"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/{id}/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Marks it read (and its inbox item).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/read-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Marks every unread announcement read (and their inbox items).
         *
         *     **呼叫方式**：瀏覽器、CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementsMarked"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/internal/alerts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Alertmanager webhook (version 4). Requires `Authorization: Bearer ALERTMANAGER_WEBHOOK_TOKEN`; 404 when no token is configured. Warning and critical alerts are remembered for 需要處理; a critical alert that starts firing becomes a 系統告警 notification for the IT staff, and its resolve updates that notification in place.
         *
         *     **呼叫方式**：Webhook　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AlertWebhookResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/alerts/active": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Alert groups with a warning or critical alert still firing, from the alert state; administrators only.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ActiveAlerts"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/connect-bridge/credentials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Bridge credentials, newest first (never the token or its hash).
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BridgeCredentialList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates the bridge credential when none is current (409 otherwise: rotate it). Needs a recent verification. The token is shown once.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedBridgeCredential"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/connect-bridge/credentials/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Replaces the current credential. The previous one keeps working for `overlapMinutes` (0–1440, default 60; 0 ends it now); one rotated earlier and still in its overlap ends now. Needs a recent verification. The token is shown once.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateBridgeCredential"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedBridgeCredential"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/connect-bridge/credentials/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Ends a credential at once, including one in its rotation overlap.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {boolean} */
                            ok: true;
                        };
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/connect-token": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description P6. A 5-minute ES256 access token for HsuLab Connect (`aud` = the requested resource, which must be the Connect origin). Signed-in, fully verified, active accounts only: the browser session (same-origin POST) or the CLI's Portal API access token. Claims: iss, aud, sub, username, roles, admin, sid, auth_time, amr, iat, exp.
         *
         *     **呼叫方式**：瀏覽器、CLI　**限流**：每分鐘 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectTokenRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect/trust-anchors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The passkey key IDs the web terminal trusts for a machine's genesis: the user's signing passkeys, plus every current administrator's when `admins=1` (LAB). A user reads only their own; an administrator reads any user's and the administrators' (403 otherwise). Signed-in, active accounts only; an unknown or inactive user gets [].
         *
         *     **呼叫方式**：瀏覽器　**限流**：每分鐘 120 次（每人）
         */
        get: {
            parameters: {
                query: {
                    userId: string;
                    admins?: "0" | "1";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectTrustAnchors"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/stream": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description P1. HsuLab Connect's signed directory (scope `stream:read`). Sends a snapshot when the caller has no generation, an older or newer one, or the same one with another digest; otherwise waits up to 25 s for a change, then 204. One request at a time per credential (409). Snapshots the caller did not need are limited to one a minute (429). gzip when accepted.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    generation?: string;
                    digest?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Snapshot */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectDirectorySnapshot"];
                    };
                };
                /** @description Unchanged after waiting */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Bad query */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Another long poll holds this credential */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Unprompted snapshot within a minute */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/stream-keys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description P2. Public Ed25519 keys (JWK set) for P1 signatures: the signing key, an upcoming one and recently retired ones. `memberKeys` are the keys that add a member's Passkey to the member's chain (PROTOCOL.md 12.36), never dropped. Cacheable for an hour; refetch on an unknown key ID.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Key set */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/jwk-set+json": components["schemas"]["ConnectJwkSet"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/notify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description P3. Notifications from HsuLab Connect (scope `notify:write`): at most one request per 10 s, 200 events per request and 2,000 events per hour (429 with Retry-After; nothing is written). Each event names one Portal user, who must be an active account. Event IDs are idempotent for 24 h. Only `connect.access_request` may carry an action: `deny`, POST, exactly `<Connect>/api/v1/requests/{requestId}/deny`, which the push forwards to Connect.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectNotifyBatch"];
                };
            };
            responses: {
                /** @description Per-event outcome */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectNotifyResult"];
                    };
                };
                /** @description Malformed batch */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/leases/renew": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description P4. Extends TEMPORARY route leases by 120 s (scope `leases:write`): one request per 60 s, at most 1000 route IDs. Other IDs are ignored; an expired lease is not revived.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectLeaseRenewal"];
                };
            };
            responses: {
                /** @description Renewed */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectLeaseRenewalResult"];
                    };
                };
                /** @description Malformed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/machine-events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description P5. One machine event (scope `routes:write`), 60 per minute in total; `machine.services_changed` has its own 1,000 per minute. Direct candidates are validated like route upstreams; a failure answers 422 with the problem code and changes nothing. A valid event is applied through RouteChangeService (source MACHINE): `machine.addresses_changed` sets the direct candidate of each service's routes, `machine.removed` and `service.removed` delete the attached routes, `machine.services_changed` replaces the machine's service set (D12 `publicRoute`, optional `ownerUserId`; an older `policyVersion`, or a machine already removed, answers `{ignored:"stale"}` and is not written). `routes` counts the routes changed or deleted.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectMachineEvent"];
                };
            };
            responses: {
                /** @description Applied */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            routes: number;
                        } | {
                            /** @enum {string} */
                            ignored: "stale";
                        };
                    };
                };
                /** @description Malformed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description A direct candidate failed validation; nothing changed */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectMachineEventProblem"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/machine-changes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description P8. Which Connect machines changed and who may see each (scope `notify:write`): at most 200 changes per request, 1000 user IDs and 100 role IDs per change, 600 requests per minute. Each change becomes one realtime event `connect` `{machineId, kinds}` for those people, those roles and the administrators. Nothing else is stored; the events expire with the realtime table.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectMachineChanges"];
                };
            };
            responses: {
                /** @description Published */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            published: number;
                        };
                    };
                };
                /** @description Malformed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/revocations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description P10. Device-key revocations (scope `roster:write`): the revocations Connect knows, as {userId, keyId, chainSeq, headHash, envelope}, the full set (which may be empty) or the changed ones; every entry needs its signed envelope of at most 512 KiB. An entry that cannot be stored is refused by itself and the rest of the batch is stored: the answer is `{stored, refused: [{userId, keyId, code}]}`, with `code` `invalid_entry` or `envelope_too_large`. Stored as the lowest position per user and key; a position is never raised and a row is never deleted. The same key under another user is another entry. Portal serves them in the directory snapshot as `revocations` and does not verify the envelopes.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectRevocationsBatch"];
                };
            };
            responses: {
                /** @description Processed: the stored count and the refused entries */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            stored: number;
                            refused: {
                                /** Format: uuid */
                                userId?: string;
                                keyId?: string;
                                /** @enum {string} */
                                code: "invalid_entry" | "envelope_too_large";
                            }[];
                        };
                    };
                };
                /** @description Malformed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured, or a concurrent write: retry the batch */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/chain-roots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Each user's current chain root (scope `roster:write`): `{chainRoots: [{userId, rootKeyId, generation}]}`, the full set or the changed ones. Stored as the latest per user; the generation only goes up. A user whose entry cannot be stored is refused by itself and the rest of the batch is stored: the answer is `{stored, refused: [{userId, code}]}`, with `code` `chain_root_lower_generation` (below the stored generation) or `chain_root_conflict` (another root at the same generation). Each refusal is audited. Served in the directory snapshot as `chainRoots`.
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectChainRootsBatch"];
                };
            };
            responses: {
                /** @description Processed: the stored count and the refused users */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            stored: number;
                            refused: {
                                /** Format: uuid */
                                userId: string;
                                /** @enum {string} */
                                code: "chain_root_lower_generation" | "chain_root_conflict";
                            }[];
                        };
                    };
                };
                /** @description Malformed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Not a bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured, or a concurrent write: retry the batch */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/mesh-group-approval": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Record the next signed LAB group commitment, or omit approval to renew only the latest version for ten minutes (roster:write).
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ConnectMeshGroupApprovalRequest"];
                };
            };
            responses: {
                /** @description Signed short-lived signer binding */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectMeshSignerProof"];
                    };
                };
                /** @description Invalid request */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope or unverified signer */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Group version or hash conflicts with the current head */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/mesh-approval": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Record a LAB policy commitment signed by a current administrator, or omit approval to renew proof of the exact recorded version for ten minutes (roster:write).
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ConnectMeshApprovalRequest"];
                };
            };
            responses: {
                /** @description Signed short-lived signer binding */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectMeshSignerProof"];
                    };
                };
                /** @description Invalid request */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope or unverified signer */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description A different policy hash already occupies this version */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/mesh-signer": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Verify a Connect 2 device chain against its current Passkey root and attest only the machine-card signer for ten minutes (roster:write).
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ConnectMeshSignerRequest"];
                };
            };
            responses: {
                /** @description Signed short-lived signer binding */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectMeshSignerProof"];
                    };
                };
                /** @description Invalid request */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope or unverified signer */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/connect-bridge/mesh-edge": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Attest the configured Connect 2 service key for ten minutes (roster:write).
         *
         *     **呼叫方式**：Connect 橋接　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ConnectMeshEdgeRequest"];
                };
            };
            responses: {
                /** @description Signed short-lived signer binding */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectMeshSignerProof"];
                    };
                };
                /** @description Invalid request */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing bridge credential */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Missing scope or unverified signer */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
                /** @description Limit reached */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeRateLimited"];
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/.well-known/connect-token-keys.json": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description P7. Public ES256 keys (JWK set) for HsuLab Connect access tokens. Cacheable for an hour; refetch on an unknown `kid`.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Key set */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/jwk-set+json": {
                            keys: {
                                [key: string]: string;
                            }[];
                        };
                    };
                };
                /** @description Bridge not configured */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ConnectBridgeError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What the sign-in chooser shows for a flow token.
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        get: {
            parameters: {
                query: {
                    f: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestSignInInfo"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Sends a code and a link to the email, or a neutral notice when it cannot get in. The answer is the same either way, also when this address must wait. With Turnstile on, send the token in `X-HsuLab-Challenge` (403 `challenge_required` without one).
         *
         *     **呼叫方式**：外部人員　**限流**：每 10 分鐘 10 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        email: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestCodeSent"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：外部人員　**限流**：每 10 分鐘 30 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        code: string;
                        /** @description Seconds to stay signed in; 0 is 「只在這次」. */
                        stay: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestNext"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestCodeError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The emailed link's page. Reading it changes nothing (mail scanners open links).
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        get: {
            parameters: {
                query: {
                    token: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestLinkInfo"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Continues with the emailed link; only in the browser that asked for it.
         *
         *     **呼叫方式**：外部人員　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        token: string;
                        /** @description Seconds to stay signed in; 0 is 「只在這次」. */
                        stay: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestNext"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/continue": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description For a guest already signed in on this browser: into the app, the name step or the request step. With `name`, saves it first (null skips an optional name).
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        name?: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestNext"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/request": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Asks the app's owner, or every holder of its owning role, for access (admins when it has neither).
         *
         *     **呼叫方式**：外部人員　**限流**：每小時 20 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        message: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/guest/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The external person signed in on this browser, and the apps they may open.
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestMe"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/guest/sign-out": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs the guest out here and in every app they opened from this sign-in.
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Ok: {
            /** @enum {boolean} */
            ok: true;
        };
        PortalVersion: {
            version: string | null;
        };
        ApiError: {
            error: string;
        };
        CliConfig: {
            /** Format: uri */
            issuer: string | null;
            /** @enum {string} */
            clientId: "hsulab-cli";
            /** Format: uri */
            portalResource: string;
            /** Format: uri */
            websiteResource: string | null;
            /** Format: uri */
            websiteApiBase: string | null;
        };
        CliSessionList: {
            items: components["schemas"]["CliSession"][];
        };
        CliSession: {
            /** Format: uuid */
            id: string;
            deviceLabel: string | null;
            /** @enum {string} */
            scope: "full" | "connect";
            /** Format: uuid */
            machineId: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            current: boolean;
        };
        CliSessionRevoked: {
            /** @enum {boolean} */
            ok: true;
        };
        CliSessionRescope: {
            /** @enum {string} */
            scope: "connect";
        };
        StartEmail: {
            identity: string;
        };
        User: {
            /** Format: uuid */
            id: string;
            username: string;
            /** Format: email */
            email: string;
            displayName: string;
            /** @enum {string} */
            status: "PENDING" | "ACTIVE" | "DISABLED";
            /** @enum {string} */
            kind?: "PERSON" | "AUTOMATION";
            roles: string[];
            recoveryRequired?: boolean;
            /** @enum {string|null} */
            nasTier?: "MEMBER" | "ADMIN" | null;
            itNotifications?: boolean;
        };
        MfaRequired: {
            /** @enum {string} */
            mfa: "required";
        };
        VerifyEmail: {
            identity: string;
            code: string;
        };
        SignInStarted: {
            /** Format: uuid */
            requestId: string;
            number: number;
            /** Format: date-time */
            expiresAt: string;
        };
        SignInDevicesAsked: {
            /** Format: date-time */
            expiresAt: string;
        };
        SignInRequestState: {
            /** @enum {string} */
            state: "pending" | "approved" | "denied" | "mismatch" | "expired" | "cancelled";
            user?: components["schemas"]["User"];
        };
        SignInApprovalRequest: {
            /** Format: uuid */
            id: string;
            device: string;
            ipAddress: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            expiresAt: string;
            choices: number[];
            /** @enum {string} */
            state: "pending" | "approved" | "denied" | "mismatch" | "expired" | "cancelled";
            hasPasskey: boolean;
        };
        PasskeyOptions: {
            /** Format: uuid */
            challengeId: string;
            options: {
                challenge: string;
            };
        };
        SignInApprovalNumber: {
            number: number;
        };
        SignInApprovalAssertion: {
            /** Format: uuid */
            challengeId: string;
            credential: {
                id: string;
                rawId: string;
                /** @enum {string} */
                type: "public-key";
                response: {
                    clientDataJSON: string;
                    attestationObject?: string;
                    authenticatorData?: string;
                    signature?: string;
                    transports?: string[];
                } & {
                    [key: string]: unknown;
                };
                clientExtensionResults: {
                    [key: string]: unknown;
                };
            } & {
                [key: string]: unknown;
            };
            number: number;
        };
        DeviceApprovalSetting: {
            enabled: boolean;
            thisDevice: boolean;
        };
        SignInRequestsSwitch: {
            accepts: boolean;
        };
        PasskeyAssertion: {
            /** Format: uuid */
            challengeId: string;
            credential: {
                id: string;
                rawId: string;
                /** @enum {string} */
                type: "public-key";
                response: {
                    clientDataJSON: string;
                    attestationObject?: string;
                    authenticatorData?: string;
                    signature?: string;
                    transports?: string[];
                } & {
                    [key: string]: unknown;
                };
                clientExtensionResults: {
                    [key: string]: unknown;
                };
            } & {
                [key: string]: unknown;
            };
            /** @description Optional. base64url of the canonical JCS bytes of a `hsulab.session-key/1` document; the assertion's challenge is then base64url(SHA-256(those bytes)) and the document's nonce is this challenge's value. */
            sessionKey?: string;
        };
        MfaVerify: {
            code?: string;
            recoveryCode?: string;
        };
        OAuthProvider: {
            /** @enum {string} */
            provider: "github" | "discord";
            configured: boolean;
        };
        OAuthRedirect: {
            /** Format: uri */
            url: string;
        };
        StartOAuth: {
            /** @enum {string} */
            purpose: "login" | "link" | "reauth";
            returnTo?: string;
            popup?: string;
        };
        Me: components["schemas"]["User"] & {
            tabBar: components["schemas"]["TabBar"];
            adminStepUp: boolean;
        };
        TabBar: {
            workspace: ("/account" | "/" | "/mailbox" | "/announcements" | "/services/apps" | "/nas" | "/connect" | "/cli" | "/status" | "/docs")[];
            console: ("/admin" | "/" | "/admin/users" | "/admin/apps" | "/admin/connect" | "/admin/mailboxes" | "/admin/nas" | "/admin/tokens" | "/admin/sync" | "/admin/audit" | "/admin/notifications" | "/admin/system" | "/status" | "/docs")[];
        };
        Session: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            authMethod: "EMAIL" | "PASSKEY" | "GITHUB" | "DISCORD" | "AUTOMATION_KEY" | "DEVICE";
            device: string;
            approvedBy?: string | null;
            ipAddress: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            expiresAt: string;
            current: boolean;
            /** @enum {string} */
            kind: "browser" | "cli";
            acceptsSignInRequests: boolean | null;
        };
        ChangeUsername: {
            username: string;
            expectedUsername: string;
        };
        EmailChangePending: {
            pending: {
                email: string;
                /** Format: date-time */
                expiresAt: string;
            } | null;
        };
        EmailChangeStarted: {
            email: string;
            /** Format: date-time */
            expiresAt: string;
        };
        EmailChangeRequest: {
            /** Format: email */
            email: string;
        };
        EmailChanged: {
            email: string;
        };
        EmailChangeLinkPreview: {
            username: string;
            email: string;
            /** Format: date-time */
            expiresAt: string;
        };
        EmailChangeLink: {
            token: string;
        };
        ClientSlowRequest: {
            /** @enum {string} */
            kind: "api" | "connect" | "stream" | "chunk" | "asset";
            /** @enum {string} */
            method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
            path: string;
            status: number | null;
            pending: boolean;
            durationMs: number;
            timing: {
                queued: number;
                dns: number;
                connect: number;
                tls: number;
                ttfb: number;
                download: number;
                protocol: string;
                transferSize: number;
            } | null;
            serviceWorker: boolean;
            /** @enum {string} */
            visibility: "visible" | "hidden";
            online: boolean;
            inflight: number;
            page: string;
            build: string | null;
        };
        Passkey: {
            /** Format: uuid */
            id: string;
            nickname: string | null;
            provider: components["schemas"]["PasskeyProvider"];
            deviceType: string;
            backedUp: boolean;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            credentialId: string;
            publicKey: string;
            canSign: boolean;
        };
        PasskeyProvider: {
            name: string;
            /** @enum {string} */
            kind: "platform" | "password_manager" | "browser";
        } | null;
        RenamePasskey: {
            nickname: string | null;
        };
        PasskeyChainLinkResult: {
            signature: {
                /** @enum {string} */
                type: "portal";
                keyId: string;
                signature: string;
            };
        };
        PasskeyChainLink: {
            payload: string;
        };
        LinkedIdentity: {
            /** @enum {string} */
            provider: "github" | "discord";
            username: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
        };
        AppConsent: {
            /** Format: uuid */
            applicationId: string;
            name: string;
            owner: string;
            url: string;
            grantedAt: string;
        };
        MfaStatus: {
            available: boolean;
            totpEnabled: boolean;
            /** Format: date-time */
            confirmedAt: string | null;
            recoveryCodesRemaining: number;
        };
        TotpSetup: {
            secret: string;
            uri: string;
        };
        RecoveryCodes: {
            codes: string[];
        };
        TotpCode: {
            code: string;
        };
        ReauthStatus: {
            /** Format: date-time */
            recentUntil: string | null;
            passkey: boolean;
            email: string;
            mfa: boolean;
            strong: boolean;
            oauth: ("github" | "discord")[];
        };
        ReauthPasskeyOptions: components["schemas"]["PasskeyOptions"] & {
            /** Format: date-time */
            sessionExpiresAt: string;
        };
        ReauthResult: {
            /** Format: uuid */
            userId: string;
            /** Format: date-time */
            recentUntil: string;
            sessionKeyBound?: boolean;
        };
        ReauthEmail: {
            code: string;
        };
        ReauthMfa: {
            totpCode?: string;
            recoveryCode?: string;
        };
        PersonalPrefix: {
            prefix: string;
            suffixes: string[];
            wildcards: string[];
            routes: number;
        };
        PersonalPrefixPreview: {
            from: string;
            to: string;
            problem: string | null;
            routes: {
                /** Format: uuid */
                id: string;
                hostname: string;
                newHostname: string;
            }[];
        };
        PersonalPrefixChanged: {
            prefix: string;
            from: string;
            routes: {
                /** Format: uuid */
                id: string;
                hostname: string;
                newHostname: string;
            }[];
            receipt: {
                change: number | null;
                configVersion: number | null;
                generation: number;
            };
        };
        PersonalPrefixChange: {
            /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
            prefix: string;
            /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
            expectedPrefix: string;
        };
        PersonalPrefixOverview: {
            dnsConfigured: boolean;
            counts: {
                pending: number;
                ready: number;
                error: number;
            };
            errors: {
                prefix: string;
                code: string;
                at: string | null;
            }[];
            reserved: {
                prefix: string;
                createdAt: string;
            }[];
        };
        AppRoutesOverview: {
            configured: boolean;
            /** Format: ip */
            wanAddress: string | null;
            wanConfigured: boolean;
            allowAnyUpstream: boolean;
            suffix: string | null;
            internalSuffix: string | null;
            infraSuffix: string | null;
            namespace: string;
            zonesAllowed: boolean;
            labDomains: string[];
            labDomainsAllowed: boolean;
            accessPeople?: {
                /** Format: uuid */
                id: string;
                displayName: string;
                username: string;
            }[];
            roles: {
                key: string;
                label: string;
            }[];
            networks: components["schemas"]["UpstreamNetwork"][];
            routes: components["schemas"]["AppRoute"][];
            gateways: components["schemas"]["GatewayAgent"][];
            sync: components["schemas"]["GatewaySync"];
        };
        UpstreamNetwork: {
            /** Format: uuid */
            id: string;
            cidr: string;
            label: string;
            routes: number;
        };
        AppRoute: {
            /** Format: uuid */
            id: string;
            revision: number;
            /** Format: uuid */
            applicationId: string;
            name: string;
            hostnameLabel: string;
            hostname: string;
            customHost: string | null;
            /** @enum {string} */
            ingress: "INTERNAL" | "WAN";
            /** @enum {string} */
            zone: "LAB" | "INFRA" | "MEMBER";
            namespace: string;
            upstream: components["schemas"]["AppRouteUpstream"];
            machine: components["schemas"]["AppRouteMachine"] | null;
            enabled: boolean;
            accessPolicy: components["schemas"]["AppRouteAccessPolicy"];
            /** @enum {string} */
            access: "PUBLIC" | "SSO" | "SSO_ROLES";
            accessRoles: string[];
            sourceAllowlist: string[];
            listed: boolean;
            directoryRoles: string[];
            category: string;
            rules: (components["schemas"]["AppRouteRule"] & {
                /** Format: uuid */
                id: string;
            })[];
            tokenHeader: string | null;
            lease: components["schemas"]["AppRouteLease"];
            /** @enum {string} */
            status: "live" | "waiting_machine";
            /** @enum {string|null} */
            statusReason: "service_not_public" | "machine_owner_required" | null;
            /** Format: date-time */
            updatedAt: string;
        };
        AppRouteUpstream: {
            /** @enum {string} */
            scheme: "http" | "https";
            host: string;
            port: number;
            insecure: boolean;
        } | null;
        AppRouteMachine: components["schemas"]["AppRouteMachineTarget"] & {
            directCandidate: string | null;
        };
        AppRouteMachineTarget: {
            /** Format: uuid */
            machineId: string;
            service: string;
            /** @enum {string} */
            mode: "AUTO" | "DIRECT" | "TUNNEL";
        };
        AppRouteAccessPolicy: {
            /** @enum {string} */
            mode: "PUBLIC" | "SIGN_IN";
            members: {
                enabled: boolean;
                rolesOnly: boolean;
                userIds?: string[];
            };
            externals: {
                enabled: boolean;
            };
        };
        AppRouteRule: {
            prefix: string;
            methods: ("GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS")[];
            /** @enum {string} */
            mode: "PUBLIC" | "SSO" | "SSO_OR_TOKEN" | "TOKEN";
            /**
             * @default ANY
             * @enum {string}
             */
            audience: "ANY" | "MEMBERS" | "EXTERNALS";
        };
        AppRouteLease: {
            /** @enum {string} */
            kind: "TEMPORARY" | "SERVICE";
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            lastSeenAt: string | null;
            device: string | null;
        } | null;
        GatewayAgent: {
            agentId: string;
            appliedVersion: number | null;
            /** Format: date-time */
            lastSeenAt: string;
            lastError: string | null;
            /** Format: date-time */
            certificateNotAfter: string | null;
            online: boolean;
            agentVersion: string | null;
            outdated: boolean;
        };
        GatewaySync: {
            cursor: string;
            configVersion: number | null;
            /** Format: date-time */
            configAt: string | null;
            generation: number;
            agents: {
                agentId: string;
                online: boolean;
                appliedVersion: number | null;
                accessGeneration: number | null;
                /** Format: date-time */
                lastSeenAt: string;
                lastError: string | null;
                routeErrors: {
                    /** Format: uuid */
                    routeId: string;
                    code: string;
                }[];
                agentVersion: string | null;
                outdated: boolean;
            }[];
            notServed: {
                /** Format: uuid */
                routeId: string;
                code: string;
            }[];
            warnings: {
                /** Format: uuid */
                routeId: string;
                code: string;
            }[];
        };
        AppRouteChanged: components["schemas"]["AppRoute"] & {
            receipt: components["schemas"]["RouteChangeReceipt"];
        };
        RouteChangeReceipt: {
            revision: number;
            configVersion: number | null;
            generation: number;
            change?: number | null;
        };
        GatewayConfigInvalid: {
            /** @enum {string} */
            error: "gateway_config_invalid";
            problem: string;
            /** Format: uuid */
            routeId: string | null;
        };
        CustomHostDnsProblem: {
            /** @enum {string} */
            error: "custom_host_dns";
            host: string;
            /** Format: ip */
            expected: string;
            found: string[];
            /** @enum {string} */
            reason: "missing" | "mismatch" | "unreachable";
            proxied: boolean;
        };
        AppRouteInput: {
            name: string;
            hostnameLabel: string;
            /**
             * @default WAN
             * @enum {string}
             */
            ingress: "INTERNAL" | "WAN";
            /** @enum {string} */
            zone?: "LAB" | "INFRA" | "MEMBER";
            customHost?: string | null;
            upstream: components["schemas"]["AppRouteUpstream"];
            machine?: components["schemas"]["AppRouteMachineTarget"] | null;
            enabled: boolean;
            accessPolicy?: components["schemas"]["AppRouteAccessPolicy"];
            /** @enum {string} */
            access?: "PUBLIC" | "SSO" | "SSO_ROLES";
            accessRoles: string[];
            sourceAllowlist: string[];
            listed: boolean;
            directoryRoles: string[];
            /** @default 未分類 */
            category: string;
            rules?: components["schemas"]["AppRouteRule"][];
            tokenHeader?: string | null;
            /** @enum {string} */
            lease?: "temporary" | "service";
            leaseDevice?: string;
        };
        CustomHostCheck: {
            ok: boolean;
            host: string;
            /** Format: ip */
            expected: string;
            found: string[];
            /** @enum {string|null} */
            reason: "missing" | "mismatch" | "unreachable" | null;
            proxied: boolean;
        };
        CustomHostCheckInput: {
            host: string;
            /** Format: uuid */
            routeId?: string;
        };
        AppRouteConflict: {
            /** @enum {string} */
            error: "route_revision_conflict";
            conflictingFields: string[];
            by: {
                name: string;
            } | null;
            /** Format: date-time */
            at: string | null;
        };
        UpdateAppRoute: {
            name?: string;
            hostnameLabel?: string;
            /** @enum {string} */
            ingress?: "INTERNAL" | "WAN";
            /** @enum {string} */
            zone?: "LAB" | "INFRA" | "MEMBER";
            customHost?: string | null;
            upstream?: components["schemas"]["AppRouteUpstream"];
            machine?: components["schemas"]["AppRouteMachineTarget"] | null;
            enabled?: boolean;
            accessPolicy?: components["schemas"]["AppRouteAccessPolicy"];
            /** @enum {string} */
            access?: "PUBLIC" | "SSO" | "SSO_ROLES";
            accessRoles?: string[];
            sourceAllowlist?: string[];
            listed?: boolean;
            directoryRoles?: string[];
            category?: string;
            rules?: components["schemas"]["AppRouteRule"][];
            tokenHeader?: string | null;
            expectedRevision: number;
        };
        RouteDeleted: {
            /** @enum {boolean} */
            ok: true;
            gatewayVersion: number | null;
            removalPending: boolean;
            receipt: components["schemas"]["RouteChangeReceipt"] | null;
        };
        DeleteAppRoute: {
            /** @default false */
            deleteSso: boolean;
        };
        AppRouteGone: {
            /** @enum {string} */
            error: "route_deleted";
            /** @enum {string} */
            reason: "deleted" | "lease_expired";
        };
        UpstreamNetworkInput: {
            cidr: string;
            label: string;
        };
        UpstreamNetworkDeletion: {
            network: components["schemas"]["UpstreamNetwork"];
            unserved: {
                /** Format: uuid */
                id: string;
                hostname: string;
            }[];
            relayed: {
                /** Format: uuid */
                id: string;
                hostname: string;
            }[];
        };
        UpstreamNetworkRemoved: {
            /** @enum {boolean} */
            ok: true;
            unserved: {
                /** Format: uuid */
                id: string;
                hostname: string;
            }[];
        };
        PublishedGatewayConfig: {
            version: number;
            routes: number;
        };
        PublishGatewayConfig: {
            expectedVersion?: number | null;
        };
        GatewayAgentConfig: {
            version: number;
            body: string;
            signature: string;
        };
        GatewayAgentReport: {
            agentId: string;
            appliedVersion: number | null;
            error: string | null;
            /** Format: date-time */
            certificateNotAfter: string | null;
            routeErrors?: {
                /** Format: uuid */
                routeId: string;
                code: string;
            }[];
            agentVersion?: string;
            accessFormats?: number[];
        };
        GatewayProbeAccepted: {
            /** Format: uuid */
            id: string;
        };
        GatewayProbeRateLimited: {
            /** @enum {string} */
            error: "rate_limited";
            retryAfter: number;
        };
        GatewayProbeInput: {
            host: string;
            port: number;
            /** @enum {string} */
            scheme: "http" | "https";
            insecure?: boolean;
            /** @default / */
            path: string;
            websocket?: boolean;
        };
        GatewayProbe: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            status: "pending" | "done" | "expired";
            hint: string | null;
            target: {
                /** @enum {string} */
                scheme: "http" | "https";
                host: string;
                port: number;
                insecure: boolean;
                path: string;
                websocket: boolean;
            };
            results: {
                gatewayId: string;
                gatewayName: string;
                /** @enum {string} */
                tcp: "ok" | "refused" | "timeout" | "unreachable" | "error";
                http: {
                    status: number;
                } | null;
                /** @enum {string|null} */
                tls: "ok" | "invalid" | null;
                /** @enum {string|null} */
                websocket: "ok" | "rejected" | "not_tested" | null;
                latencyMs: number | null;
            }[];
        };
        AppRouteHistory: {
            revisions: components["schemas"]["AppRouteRevision"][];
            nextCursor: number | null;
        };
        AppRouteRevision: {
            revision: number;
            changed: string[];
            /** @enum {string} */
            source: "WEB" | "CLI" | "LEASE" | "REVERT" | "SYSTEM" | "MIGRATION" | "MACHINE" | "API";
            actor: {
                /** Format: uuid */
                id: string;
                name: string;
            } | null;
            /** Format: date-time */
            createdAt: string;
            snapshot: components["schemas"]["AppRouteSnapshot"];
        };
        AppRouteSnapshot: {
            /** @enum {number} */
            v: 2;
            name: string;
            hostnameLabel: string;
            /** @enum {string} */
            ingress: "INTERNAL" | "WAN";
            /** @default null */
            customHost: string | null;
            /**
             * @default LAB
             * @enum {string}
             */
            zone: "LAB" | "INFRA" | "MEMBER";
            /** @default  */
            namespace: string;
            upstream: components["schemas"]["AppRouteUpstream"];
            /** @default null */
            machine: components["schemas"]["AppRouteMachineTarget"] | null;
            enabled: boolean;
            access: components["schemas"]["AppRouteAccessPolicy"];
            accessRoles: string[];
            sourceAllowlist: string[];
            listed: boolean;
            directoryRoles: string[];
            category: string;
            rules: components["schemas"]["AppRouteRule"][];
            tokenHeader: string | null;
        } | null;
        RevertAppRoute: {
            toRevision: number;
            expectedRevision: number;
        };
        RouteServiceTokens: {
            items: components["schemas"]["AccessToken"][];
        };
        AccessToken: {
            /** Format: uuid */
            id: string;
            name: string;
            prefix: string;
            /** @enum {string} */
            kind: "PERSONAL" | "SERVICE";
            owner: {
                /** Format: uuid */
                id: string;
                displayName: string;
                username: string;
            } | null;
            routes: components["schemas"]["AccessTokenRoute"][];
            scopes: ("GATEWAY" | "DIRECTORY")[];
            rateLimit: number | null;
            directoryRateLimit: number | null;
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            revokedAt: string | null;
            /** Format: date-time */
            lastUsedAt: string | null;
            useCount: number;
            /** Format: date-time */
            rotatedAt: string | null;
            /** Format: date-time */
            previousValidUntil: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        AccessTokenRoute: {
            /** Format: uuid */
            id: string;
            name: string;
            hostname: string;
        };
        CreatedAccessToken: {
            token: string;
            item: components["schemas"]["AccessToken"];
        };
        NewRouteServiceToken: {
            name: string;
            scopes: ("GATEWAY" | "DIRECTORY")[];
            /** @default null */
            rateLimit: number | null;
            /** @default null */
            directoryRateLimit: number | null;
            /**
             * Format: date-time
             * @default null
             */
            expiresAt: string | null;
        };
        RotateAccessToken: {
            /** @default 24 */
            overlapHours: number;
        };
        AccessPreview: {
            /** @enum {string} */
            outcome: "allowed" | "allowed_anonymous" | "sign_in_required" | "token_required" | "denied";
            identity: boolean;
            requirement: string;
            audience: string;
            rule: {
                /** Format: uuid */
                id: string;
                prefix: string;
                methods: string[];
            } | null;
            reasons: string[];
            subject: {
                /** @enum {string} */
                kind: "anonymous" | "member" | "guest";
                name: string | null;
            };
        };
        AccessPreviewInput: {
            who: {
                /** Format: uuid */
                userId: string;
            } | {
                /** Format: email */
                email: string;
            } | {
                /** @enum {boolean} */
                anonymous: true;
            };
            /** @default / */
            path: string;
            /**
             * @default GET
             * @enum {string}
             */
            method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
        };
        RouteSessionsRevoked: {
            /** @enum {boolean} */
            ok: true;
            members: number;
            guests: number;
        };
        RouteExternals: {
            settings: components["schemas"]["ExternalSettings"];
            patterns: components["schemas"]["ExternalPattern"][];
            counts: {
                guests: number;
                pending: number;
                signedIn: number;
            };
        };
        ExternalSettings: {
            requestAccess: boolean;
            maxSessionSeconds: number;
            defaultSessionSeconds: number;
            /** @enum {string} */
            nameMode: "OFF" | "OPTIONAL" | "REQUIRED";
            welcomeText: string | null;
            /** Format: email */
            contactEmail: string | null;
            defaultGrantDays: number | null;
        };
        ExternalPattern: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            effect: "ALLOW" | "DENY";
            pattern: string;
            note: string | null;
            broad: boolean;
        };
        GuestList: {
            items: components["schemas"]["RouteGuest"][];
        };
        RouteGuest: {
            /** Format: uuid */
            id: string;
            email: string;
            name: string | null;
            /** @enum {string} */
            source: "LIST" | "PATTERN" | "REQUEST" | "INVITE";
            /** @enum {string} */
            status: "active" | "expired" | "revoked";
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            lastSignInAt: string | null;
            sessions: number;
            note: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        GuestsAdded: {
            added: string[];
            existing: string[];
            invalid: string[];
            members: string[];
        };
        AddRouteGuests: {
            emails: string[];
            /** Format: date-time */
            expiresAt: string | null;
            notify: boolean;
            note?: string | null;
        };
        UpdateRouteGuest: {
            /** Format: date-time */
            expiresAt?: string | null;
            note?: string | null;
        };
        AccessRequestList: {
            items: components["schemas"]["RouteAccessRequest"][];
        };
        RouteAccessRequest: {
            /** Format: uuid */
            id: string;
            email: string;
            name: string | null;
            message: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        AppDeletion: {
            app: {
                /** Format: uuid */
                id: string;
                slug: string;
                name: string;
                /** @enum {string} */
                type: "BOOKMARK" | "OIDC" | "SAML" | "FORWARD_AUTH";
            };
            route: {
                /** Format: uuid */
                id: string;
                hostname: string;
                served: boolean;
            } | null;
            linkedSignIn: {
                /** Format: uuid */
                id: string;
                slug: string;
                name: string;
            } | null;
            signInFor: {
                /** Format: uuid */
                id: string;
                hostname: string;
            } | null;
            sso: {
                /** @enum {string} */
                protocol: "OIDC" | "SAML";
            } | null;
            links: number;
            accessRoles: number;
            directoryRoles: number;
            preferences: number;
            icon: boolean;
            warnings: string[];
        };
        AppDeleted: {
            /** @enum {boolean} */
            ok: true;
            gatewayVersion: number | null;
            removalPending: boolean;
        };
        RouteSsoLink: {
            /** Format: uuid */
            applicationId: string;
        };
        DirectorySettings: {
            showRecent: boolean;
        };
        DirectoryApplication: components["schemas"]["Application"] & {
            favorite: boolean;
            /** Format: date-time */
            lastOpenedAt: string | null;
            maintenance: components["schemas"]["ApplicationMaintenance"];
            /** Format: uuid */
            iconId: string | null;
            links: components["schemas"]["DirectoryLink"][];
            /**
             * @description category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, owned by the admin role (未分類). Lists show categories, then 成員的應用, then 未分類.
             * @enum {string}
             */
            section: "category" | "member" | "uncategorized";
            owner: components["schemas"]["AppOwner"];
            /** @description Order within its section (then by name). */
            sortOrder: number;
        };
        ApplicationMaintenance: {
            reason: string;
            /** Format: uri */
            alternativeUrl: string | null;
        } | null;
        DirectoryLink: {
            /** Format: uuid */
            id: string;
            label: string;
            /** Format: uri */
            url: string;
            /**
             * Format: uuid
             * @description The link's icon (GET /api/v1/apps/{id}/links/{linkId}/icon).
             */
            iconId: string | null;
            iconGlyph: components["schemas"]["IconGlyph"];
        };
        /** @description Set when the icon has no background: draw this glyph on the chip instead of the image. */
        IconGlyph: {
            elements: {
                /** @enum {string} */
                tag: "path" | "circle" | "rect" | "ellipse" | "line" | "polyline" | "polygon";
                /** @description SVG attributes in React/camelCase form (strokeWidth, fillRule, …). */
                attributes: {
                    [key: string]: string | number;
                };
            }[];
            /** @description The glyph's #RRGGBB, or null for the chip's text colour (light and dark). */
            color: string | null;
        } | null;
        /** @description Who owns the app: one person or one role, always one of the two. */
        AppOwner: {
            /** @enum {string} */
            kind: "person";
            /** Format: uuid */
            id: string;
            name: string;
        } | {
            /** @enum {string} */
            kind: "role";
            /** Format: uuid */
            id: string;
            key: string;
            name: string;
        };
        Application: {
            /** Format: uuid */
            id: string;
            slug: string;
            name: string;
            description: string;
            category: string;
            /** @enum {string} */
            type: "BOOKMARK" | "OIDC" | "SAML" | "FORWARD_AUTH";
            /** Format: uri */
            url: string;
        };
        FavoriteApplication: {
            favorite: boolean;
        };
        TabBarUpdate: {
            /** @enum {string} */
            context: "workspace";
            tabs: ("/account" | "/" | "/mailbox" | "/announcements" | "/services/apps" | "/nas" | "/connect" | "/cli" | "/status" | "/docs")[];
        } | {
            /** @enum {string} */
            context: "console";
            tabs: ("/admin" | "/" | "/admin/users" | "/admin/apps" | "/admin/connect" | "/admin/mailboxes" | "/admin/nas" | "/admin/tokens" | "/admin/sync" | "/admin/audit" | "/admin/notifications" | "/admin/system" | "/status" | "/docs")[];
        };
        UserDeletion: {
            user: {
                /** Format: uuid */
                id: string;
                username: string;
                displayName: string;
                /** @enum {string} */
                kind: "PERSON" | "AUTOMATION";
            };
            self: boolean;
            sessions: number;
            passkeys: number;
            apiTokens: number;
            accessTokens: number;
            automationKeys: number;
            pushDevices: number;
            roles: string[];
            signInLinks: string[];
            apps: {
                /** Format: uuid */
                id: string;
                slug: string;
                name: string;
                hostname: string | null;
                memberZone: boolean;
            }[];
            mailboxes: {
                /** Format: uuid */
                id: string;
                address: string;
                label: string;
            }[];
            sharedMailboxes: number;
            nas: {
                username: string;
            } | null;
            machines: number;
            announcements: number;
        };
        UserDeleted: {
            /** @enum {boolean} */
            ok: true;
            nasQueued: boolean;
            appsHandedOver: number;
            mailboxesHandedOver: number;
        };
        UserPage: {
            items: components["schemas"]["UserListItem"][];
            /** Format: uuid */
            nextCursor: string | null;
            /** @description Accounts matching the filters, all pages */
            total: number;
        };
        UserListItem: components["schemas"]["User"] & {
            /** @description Registered passkeys */
            passkeys: number;
            /** Format: date-time */
            createdAt: string;
        };
        CreatedUser: components["schemas"]["User"] & {
            /** @enum {string} */
            invitation: "accepted" | "failed" | "limited";
        };
        CreateUser: {
            username: string;
            /** Format: email */
            email: string;
            displayName: string;
            roles: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
            /**
             * @default null
             * @enum {string|null}
             */
            nasTier: "MEMBER" | "ADMIN" | null;
        };
        UpdateUser: {
            /** @enum {string} */
            status?: "PENDING" | "ACTIVE" | "DISABLED";
            roles?: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
            expectedRoles?: string[];
            /** @enum {string|null} */
            nasTier?: "MEMBER" | "ADMIN" | null;
            /** @enum {string|null} */
            expectedNasTier?: "MEMBER" | "ADMIN" | null;
            /** @enum {boolean} */
            confirmAdmin?: true;
        };
        AutomationChallenge: {
            /** Format: uuid */
            challengeId: string;
            challenge: string;
            /** Format: date-time */
            expiresAt: string;
        };
        AutomationChallengeRequest: {
            username: string;
            keyId: string;
        };
        CreatedAutomationAccount: components["schemas"]["User"] & {
            key: components["schemas"]["AutomationKey"];
        };
        AutomationKey: {
            keyId: string;
            label: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            /** Format: date-time */
            revokedAt: string | null;
        };
        CreateAutomationAccount: {
            username: string;
            displayName: string;
            /**
             * @default [
             *       "member"
             *     ]
             */
            roles: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
            /** @description base64url (no padding) of the raw 32-byte Ed25519 public key. */
            publicKey: string;
            keyLabel: string;
            /** @enum {boolean} */
            confirmAdmin?: true;
        };
        AutomationAccount: {
            keys: components["schemas"]["AutomationKey"][];
            activeSessions: number;
        };
        AutomationKeyInput: {
            /** @description base64url (no padding) of the raw 32-byte Ed25519 public key. */
            publicKey: string;
            keyLabel: string;
        };
        UserSecurity: {
            totpEnabled: boolean;
            recoveryCodesRemaining: number;
            passkeys: number;
            identities: ("github" | "discord")[];
            activeSessions: number;
        };
        ResetMfa: {
            reason: string;
        };
        AuditEvent: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            actorId: string | null;
            actorName: string | null;
            action: string;
            targetType: string;
            targetId: string | null;
            outcome: string;
            /** Format: date-time */
            createdAt: string;
        };
        ServiceStatus: {
            /** Format: date-time */
            checkedAt: string;
            services: {
                key: string;
                label: string;
                /** @enum {string} */
                status: "operational" | "unavailable" | "disabled";
            }[];
        };
        WafEvents: {
            groups?: {
                key: string;
                total: number;
                blocked: number;
            }[];
            items: {
                country: string;
                cursor: number;
                /** Format: uuid */
                id: string;
                time: number;
                site: string;
                ip: string;
                path: string;
                method: string;
                blocked: boolean;
                protocol: string;
                headers: {
                    "user-agent"?: string;
                    "content-type"?: string;
                    accept?: string;
                };
                rules: {
                    name: string;
                    zones: string[];
                }[];
            }[];
        };
        WafStatus: components["schemas"]["WafMode"] & {
            engine: boolean | null;
            checked: number | null;
            blocked: number | null;
            tests: number | null;
            /** @enum {string|null} */
            observed: "protect" | "monitor" | "custom" | null;
        };
        WafMode: {
            /** @enum {string} */
            mode: "protect" | "monitor" | "custom";
            revision: string;
        };
        WafPolicy: {
            id: string;
            block: ("patch" | "files" | "sql" | "xss" | "code" | "scanner" | "protocol")[];
            exceptions: {
                site: string;
                path: string;
                /** @enum {string} */
                method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
                rule: string;
                /** @enum {string} */
                action: "observe" | "skip";
                until: number;
            }[];
            revision: string;
            ready: boolean;
        };
        WafEdit: {
            revision: string;
            /** @enum {string} */
            op: "groups";
            block: ("patch" | "files" | "sql" | "xss" | "code" | "scanner" | "protocol")[];
        } | {
            revision: string;
            /** @enum {string} */
            op: "revoke";
            index: number;
        } | {
            revision: string;
            /** @enum {string} */
            op: "add";
            /** Format: uuid */
            event: string;
            rule: string;
            /** @enum {string} */
            action: "observe" | "skip";
            permanent: boolean;
        };
        NetworkStatus: {
            /** @enum {string} */
            state: "unknown" | "down" | "up";
            stepSeconds: number;
            incidents: {
                /** Format: date-time */
                start: string;
                /**
                 * Format: date-time
                 * @description null while ongoing
                 */
                end: string | null;
                seconds: number;
            }[];
        };
        ProbeTargets: {
            targets: string[];
            labels: {
                [key: string]: string;
            };
        }[];
        ServiceMonitoring: {
            /** @enum {boolean} */
            configured: false;
        } | {
            /** @enum {boolean} */
            configured: true;
            /** Format: date-time */
            checkedAt: string;
            /** Format: date-time */
            historyEnd: string;
            historyStepSeconds: number;
            trendStepSeconds: number;
            services: components["schemas"]["ServiceSummary"][];
        };
        ServiceSummary: {
            id: string;
            name: string;
            /** @enum {string} */
            kind: "core" | "route";
            category: string | null;
            /**
             * Format: uri
             * @description Probed address; null for members when it is not public (LAN/VPN routes, NAS, mail)
             */
            url: string | null;
            /** @enum {string|null} */
            ingress: "wan" | "internal" | null;
            /**
             * @description category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, owned by the admin role (未分類). Lists show categories, then 成員的應用, then 未分類.
             * @enum {string}
             */
            section: "category" | "member" | "uncategorized";
            /** @description 成員的應用 only: the member who runs it */
            owner: string | null;
            /** @enum {string} */
            state: "up" | "down" | "unknown";
            uptime: {
                day: number | null;
                week: number | null;
                month: number | null;
            };
            /** @description Server response time (blackbox processing + transfer phases), latest probe */
            latencyMs: number | null;
            /** @description 95th percentile of the server response time over 24 hours */
            latencyP95Ms: number | null;
            /** @description Whole probe time of the latest probe, including DNS and a new TCP/TLS connection */
            totalMs: number | null;
            /** Format: date-time */
            certExpiresAt: string | null;
            /** @description Share of successful probes per history slot, oldest first; null where no data */
            history: (number | null)[];
            /** @description Average response time (ms) per trend slot, oldest first; null where no data */
            latencyTrend: (number | null)[];
        };
        IncidentLog: {
            /** Format: date-time */
            checkedAt: string;
            /** Format: date-time */
            since: string;
            stepSeconds: number;
            incidents: {
                /** Format: date-time */
                start: string;
                /**
                 * Format: date-time
                 * @description null while ongoing
                 */
                end: string | null;
                seconds: number;
                serviceId: string;
                serviceName: string;
            }[];
            truncated: boolean;
        };
        ClusterDetail: {
            /** Format: date-time */
            checkedAt: string;
            nodeStepSeconds: number;
            workloadStepSeconds: number;
            nodes: {
                name: string;
                cpu: {
                    now: number | null;
                    /** @description Value per slot, oldest first; null where no data */
                    series: (number | null)[];
                };
                memory: {
                    now: number | null;
                    /** @description Value per slot, oldest first; null where no data */
                    series: (number | null)[];
                    totalBytes: number | null;
                };
                disks: {
                    now: number | null;
                    /** @description Value per slot, oldest first; null where no data */
                    series: (number | null)[];
                    mount: string;
                    sizeBytes: number | null;
                }[];
                /** @description Bytes per second on physical interfaces */
                network: {
                    receive: {
                        now: number | null;
                        /** @description Value per slot, oldest first; null where no data */
                        series: (number | null)[];
                    };
                    transmit: {
                        now: number | null;
                        /** @description Value per slot, oldest first; null where no data */
                        series: (number | null)[];
                    };
                };
            }[];
            workloads: {
                namespace: string;
                name: string;
                /** @enum {string} */
                kind: "deployment" | "statefulset";
                /** @description CPU cores */
                cpu: {
                    now: number | null;
                    /** @description Value per slot, oldest first; null where no data */
                    series: (number | null)[];
                };
                /** @description Working-set bytes */
                memory: {
                    now: number | null;
                    /** @description Value per slot, oldest first; null where no data */
                    series: (number | null)[];
                };
            }[];
            volumes: {
                claims: {
                    namespace: string;
                    name: string;
                }[];
                capacityBytes: number;
                availableBytes: number;
            }[];
            pods: {
                namespace: string;
                notReady: string[];
                restarts: {
                    total: number;
                    pods: {
                        name: string;
                        count: number;
                    }[];
                };
            };
        };
        BackupStatus: {
            /** @enum {boolean} */
            configured: false;
        } | {
            /** @enum {boolean} */
            configured: true;
            /** Format: date-time */
            checkedAt: string;
            schedules: {
                /** @description Backup schedule, e.g. hourly or daily */
                name: string;
                /** Format: date-time */
                lastSuccessAt: string | null;
            }[];
        };
        ServiceDetail: {
            id: string;
            name: string;
            /** @enum {string} */
            kind: "core" | "route";
            category: string | null;
            /**
             * Format: uri
             * @description Probed address; null for members when it is not public (LAN/VPN routes, NAS, mail)
             */
            url: string | null;
            /** @enum {string|null} */
            ingress: "wan" | "internal" | null;
            /**
             * @description category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, owned by the admin role (未分類). Lists show categories, then 成員的應用, then 未分類.
             * @enum {string}
             */
            section: "category" | "member" | "uncategorized";
            /** @description 成員的應用 only: the member who runs it */
            owner: string | null;
            /** @enum {string} */
            state: "up" | "down" | "unknown";
            uptime: {
                day: number | null;
                week: number | null;
                month: number | null;
            };
            /** @description Server response time (blackbox processing + transfer phases), latest probe */
            latencyMs: number | null;
            /** @description 95th percentile of the server response time over 24 hours */
            latencyP95Ms: number | null;
            /** @description Whole probe time of the latest probe, including DNS and a new TCP/TLS connection */
            totalMs: number | null;
            /** Format: date-time */
            certExpiresAt: string | null;
            /** @description Share of successful probes per history slot, oldest first; null where no data */
            history: (number | null)[];
            /** @description Average response time (ms) per trend slot, oldest first; null where no data */
            latencyTrend: (number | null)[];
            /** Format: date-time */
            checkedAt: string;
            /** @enum {string} */
            range: "24h" | "7d" | "30d";
            stepSeconds: number;
            latency: {
                /** @description Median server response time (ms) per slot, oldest first; null where no data */
                p50: (number | null)[];
                /** @description 95th percentile server response time (ms) per slot, oldest first; null where no data */
                p95: (number | null)[];
            };
            total: {
                /** @description Median whole probe time (ms) per slot, oldest first; null where no data */
                p50: (number | null)[];
                /** @description 95th percentile whole probe time (ms) per slot, oldest first; null where no data */
                p95: (number | null)[];
            };
            /** @description Average time (ms) of each request phase over the range */
            phasesMs: {
                resolve: number | null;
                connect: number | null;
                tls: number | null;
                processing: number | null;
                transfer: number | null;
            };
            /** @description Share of successful probes per slot, oldest first; null where no data */
            availability: (number | null)[];
            incidents: {
                /** Format: date-time */
                start: string;
                /**
                 * Format: date-time
                 * @description null while ongoing
                 */
                end: string | null;
                seconds: number;
            }[];
            incidentStepSeconds: number;
            /** Format: date-time */
            lastChangeAt: string | null;
        };
        SyncJob: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            provider: "github" | "cloudflare";
            target: string;
            /** @enum {string} */
            status: "queued" | "running" | "succeeded" | "failed";
            /** Format: date-time */
            updatedAt: string;
            summary: string | null;
            errorCode: string | null;
        };
        SyncOverview: {
            intervalMinutes: number;
            sources: {
                /** @enum {string} */
                provider: "github" | "cloudflare";
                target: string | null;
                configured: boolean;
                /** @enum {string} */
                mode: "inventory" | "membership";
                /** Format: date-time */
                observedAt: string | null;
                /** Format: date-time */
                nextAttemptAt: string | null;
                snapshot: components["schemas"]["InventorySnapshot"];
            }[];
            jobs: components["schemas"]["SyncJob"][];
        };
        InventorySnapshot: {
            members: {
                id: string;
                login: string;
                /** Format: uri */
                profileUrl: string;
                teams: string[];
            }[];
            resources: {
                id: string;
                /** @enum {string} */
                kind: "zone" | "tunnel" | "worker";
                name: string;
                status: string;
            }[];
            membership?: {
                invited: number;
                addedTeams: number;
                removed: number;
                reviews: number;
            };
        } | null;
        GithubPeople: {
            organization: string;
            /** @enum {string} */
            mode: "inventory" | "membership";
            /** Format: date-time */
            observedAt: string | null;
            people: {
                githubId: string;
                login: string;
                /** Format: uri */
                profileUrl: string;
                account: {
                    /** Format: uuid */
                    id: string;
                    displayName: string;
                    email: string;
                } | null;
                /** @enum {string} */
                status: "review" | "unfinished" | "expired" | "invited" | "waiting" | "leaving" | "member" | "unmanaged" | "inactive" | "outside" | "removed";
                teams: string[];
                /** Format: date-time */
                since: string | null;
                /** Format: date-time */
                expiresAt: string | null;
            }[];
        };
        SyncStarted: {
            /** Format: uuid */
            id: string;
        };
        CreateApplication: {
            slug: string;
            name: string;
            /** @default  */
            description: string;
            category: string;
            /** @enum {string} */
            type: "BOOKMARK" | "OIDC" | "SAML" | "FORWARD_AUTH";
            /** Format: uri */
            url: string;
            oidcClientId?: string;
            protocolSettings?: components["schemas"]["ApplicationSsoSettings"];
            /** @description SSO access roles; bookmarks do not protect their destination. */
            roles: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
            /** @description Directory visibility only. Defaults to roles on creation for existing callers. */
            directoryRoles?: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
        };
        ApplicationSsoSettings: components["schemas"]["OidcApplicationSettings"] | components["schemas"]["SamlApplicationSettings"];
        OidcApplicationSettings: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "OIDC";
            redirectUris: string[];
            /** @default [] */
            postLogoutRedirectUris: string[];
            /** @enum {string} */
            authMethod: "client_secret_basic" | "client_secret_post" | "none";
            /** @default true */
            pkceRequired: boolean;
            freshStrongAuth?: boolean;
            /** @enum {string} */
            signingAlgorithm: "ES256" | "RS256";
            scopes: ("openid" | "profile" | "email" | "roles" | "offline_access")[];
        };
        SamlApplicationSettings: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "SAML";
            spMetadata: string;
            /**
             * @default subject
             * @enum {string}
             */
            nameId: "subject" | "username" | "email";
            /** @default false */
            encrypted: boolean;
        };
        AdminApplication: components["schemas"]["Application"] & {
            /**
             * @description Owned by the NAS settings or an app route; edit it there.
             * @enum {string|null}
             */
            managedBy: "nas" | "app-route" | null;
            enabled: boolean;
            listed: boolean;
            /** @description Sign-in also needs an active NAS account; the NAS username is preferred_username. */
            requiresNasAccount: boolean;
            oidcClientId: string | null;
            /** @description SSO access roles. */
            roles: string[];
            /** @description Directory visibility roles; do not grant SSO access. */
            directoryRoles: string[];
            sortOrder: number;
            /** Format: uuid */
            iconId: string | null;
            iconPreset: components["schemas"]["IconPreset"];
            owner: components["schemas"]["AppOwner"];
            /** @description 我的應用: the signed-in person owns it, themselves or through a role they hold (administrators manage others without owning them). */
            mine: boolean;
            /**
             * @description category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, owned by the admin role (未分類). Lists show categories, then 成員的應用, then 未分類.
             * @enum {string}
             */
            section: "category" | "member" | "uncategorized";
            maintenance: components["schemas"]["ApplicationMaintenance"];
            links: components["schemas"]["ApplicationLink"][];
            /**
             * Format: uuid
             * @description A route's app: the OIDC/SAML app linked to the route (one catalog entry).
             */
            ssoApplicationId: string | null;
            /**
             * Format: uuid
             * @description A linked OIDC/SAML app: the route's app it belongs to; never listed on its own.
             */
            routeApplicationId: string | null;
            /** @description An OIDC/SAML app that may be attached to a route (not reserved or linked). */
            linkable: boolean;
            /** Format: date-time */
            updatedAt: string;
        };
        IconPreset: {
            /** @description Hugeicons export name. */
            icon: string;
            /** @description The tile's #RRGGBB background; the glyph colour derives from it. Null (links only): no background. */
            color: string | null;
            /** @description Without a background: the glyph's #RRGGBB, or null for the chip's text colour. */
            glyphColor: string | null;
        } | null;
        ApplicationLink: {
            /** Format: uuid */
            id: string;
            label: string;
            /** Format: uri */
            url: string;
            roles: string[];
            /**
             * Format: uuid
             * @description The link's icon (GET /api/v1/apps/{id}/links/{linkId}/icon).
             */
            iconId: string | null;
            iconPreset: components["schemas"]["IconPreset"];
            iconGlyph: components["schemas"]["IconGlyph"];
        };
        AppOwnerCandidates: {
            people: {
                /** Format: uuid */
                id: string;
                name: string;
                username: string;
            }[];
            roles: {
                /** Format: uuid */
                id: string;
                key: string;
                name: string;
                members: number;
            }[];
        };
        ApplicationCategories: {
            categories: string[];
        };
        UpdateApplication: {
            name?: string;
            description?: string;
            category?: string;
            /** Format: uri */
            url?: string;
            roles?: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
            directoryRoles?: ("member" | "admin" | "website:member" | "website:editor" | "website:admin")[];
            listed?: boolean;
            /** @description Administrators only, OIDC apps other than the NAS app. */
            requiresNasAccount?: boolean;
            sortOrder?: number;
            /** @description Maintenance notice only; null clears it. Does not change SSO access or enabled status. */
            maintenance?: {
                reason: string;
                /** Format: uri */
                alternativeUrl: string | null;
            } | null;
            /** @description A person or a role; an app always has one. Administrators may choose anyone, any team role or the admin role (the lab's); an owner may choose an active member or a team role they hold. A route's sign-in app and the route change owner together. */
            owner?: {
                /** Format: uuid */
                personId: string;
            } | {
                /** Format: uuid */
                roleId: string;
            };
        };
        AppPosition: {
            /**
             * Format: uuid
             * @description The app it follows in its section; null puts it first.
             */
            after: string | null;
        };
        Roles: {
            roles: components["schemas"]["Role"][];
        };
        Role: {
            /** Format: uuid */
            id: string;
            key: string;
            name: string;
            team: boolean;
            members: number;
            apps: number;
        };
        RoleInput: {
            name: string;
        };
        RoleDetail: components["schemas"]["Role"] & {
            people: {
                /** Format: uuid */
                id: string;
                name: string;
                username: string;
                /** @enum {string} */
                status: "PENDING" | "ACTIVE" | "DISABLED";
            }[];
            ownedApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
        };
        RoleMemberInput: {
            /** Format: uuid */
            userId: string;
        };
        RoleDeletion: {
            name: string;
            members: number;
            ownedApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            accessApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            directoryApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            mailboxes: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            links: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
        };
        ApplicationLinkInput: {
            label: string;
            url: string;
            /** @description Who sees the link in 我的應用; empty means the same people who see the app. */
            roles: string[];
        };
        UpdateApplicationLink: {
            label?: string;
            url?: string;
            /** @description Who sees the link in 我的應用; empty means the same people who see the app. */
            roles?: string[];
        };
        ApplicationLinkOrder: {
            ids: string[];
        };
        ApplicationSso: {
            version: number;
            /** @enum {string} */
            source: "database" | "deployment" | "unconfigured";
            available: boolean;
            revoked: boolean;
            settings: components["schemas"]["OidcApplicationSettings"] | components["schemas"]["SamlApplicationSettings"] | null;
            issuer: string;
            discoveryUrl: string | null;
            jwksUrl: string | null;
            clientId: string | null;
            metadataUrl: string | null;
            entityId: string | null;
            ssoUrl: string | null;
            certificatePem: string | null;
            certificateFingerprint: string | null;
            certificateExpiresAt: string | null;
            metadataXml: string | null;
            hasSecret: boolean;
        };
        ApplicationSsoWrite: {
            version: number;
            settings: components["schemas"]["ApplicationSsoSettings"];
        };
        ApplicationSsoSecret: {
            secret: string;
        };
        NasOverview: {
            configured: boolean;
            automaticSync: boolean;
            /** Format: uri */
            dsmUrl: string;
            smbPath: string | null;
            clientId: string;
            app: {
                /** Format: uuid */
                id: string;
                enabled: boolean;
                clientId: string;
                roles: {
                    key: string;
                    label: string;
                }[];
            } | null;
            groups: {
                /** @enum {string} */
                tier: "MEMBER" | "ADMIN";
                groups: string[];
                accounts: number;
            }[];
            connector: string | null;
            items: (components["schemas"]["NasAccount"] & {
                displayName: string;
                portalUsername: string;
                /** @enum {string} */
                userStatus: "PENDING" | "ACTIVE" | "DISABLED";
            })[];
        };
        NasAccount: {
            /** Format: uuid */
            userId: string;
            username: string;
            /** @enum {string} */
            tier: "MEMBER" | "ADMIN";
            /** @enum {string} */
            status: "APPLYING" | "ACTIVE" | "DISABLED" | "ERROR";
            version: number;
            /** Format: date-time */
            passwordSetAt: string | null;
            errorCode: string | null;
        };
        NasStatus: {
            configured: boolean;
            /** Format: uri */
            dsmUrl: string;
            smbPath: string | null;
            /** Format: uuid */
            connectMachineId: string | null;
            account: components["schemas"]["NasAccount"] | null;
        };
        NasFolders: {
            folders: components["schemas"]["NasFolder"][];
        };
        NasFolder: {
            name: string;
            description: string;
            /** @enum {string} */
            access: "READ_WRITE" | "READ_ONLY";
        };
        MachineAccounts: {
            accounts: components["schemas"]["MachineAccount"][];
        };
        MachineAccount: {
            /** @enum {string} */
            service: "smb";
            username: string;
            /** Format: uri */
            passwordUrl: string;
            folders: components["schemas"]["NasFolder"][] | null;
        };
        NasPasswordStrength: {
            score: number;
            entropy: number;
            acceptable: boolean;
        };
        NasPasswordChange: {
            version: number;
            password: string;
            vault?: {
                /** Format: uuid */
                challengeId: string;
                credential: {
                    id: string;
                    rawId: string;
                    /** @enum {string} */
                    type: "public-key";
                    response: {
                        clientDataJSON: string;
                        attestationObject?: string;
                        authenticatorData?: string;
                        signature?: string;
                        transports?: string[];
                    } & {
                        [key: string]: unknown;
                    };
                    clientExtensionResults: {
                        [key: string]: unknown;
                    };
                } & {
                    [key: string]: unknown;
                };
                sealed: components["schemas"]["NasPasswordSealed"];
            };
        };
        NasPasswordSealed: {
            ciphertext: string;
            iv: string;
            prfSalt: string;
            wrappedKey: string;
            wrapIv: string;
        };
        NasVaultOptions: {
            /** Format: uuid */
            challengeId: string;
            options: {
                challenge: string;
            };
            salts: {
                credentialId: string;
                prfSalt: string;
            }[];
        };
        Onboarding: {
            version: number;
            show: boolean;
            /** @enum {string|null} */
            outcome: "completed" | "dismissed" | null;
            github: {
                organization: string;
                invites: boolean;
            };
            appRouteSuffix: string | null;
            appRouteInternalSuffix: string | null;
        };
        SaveOnboarding: {
            version: number;
            /** @enum {string} */
            outcome: "completed" | "dismissed";
        };
        AccessTokenList: {
            routes: components["schemas"]["AccessTokenRoute"][];
            items: components["schemas"]["AccessToken"][];
        };
        NewAccessToken: {
            name: string;
            routeIds: string[];
            /** Format: date-time */
            expiresAt: string | null;
        };
        NewServiceToken: {
            name: string;
            routeIds: string[];
            /** Format: date-time */
            expiresAt: string | null;
            rateLimit: number | null;
            scopes?: ("GATEWAY" | "DIRECTORY")[];
            directoryRateLimit?: number | null;
        };
        AccessTokenLimit: {
            rateLimit: number | null;
        };
        ApiTokenList: {
            items: components["schemas"]["ApiToken"][];
            scopes: components["schemas"]["ApiScopeInfo"][];
            maxDays: number;
            defaultDays: number;
            maxActive: number;
        };
        ApiToken: {
            /** Format: uuid */
            id: string;
            name: string;
            prefix: string;
            scopes: ("profile:read" | "apps:read" | "apps:write" | "guests:write" | "notifications:read" | "notifications:write" | "announcements:read" | "announcements:write" | "status:read")[];
            owner: {
                /** Format: uuid */
                id: string;
                displayName: string;
                username: string;
            };
            /** Format: date-time */
            expiresAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            lastUsedFrom: string | null;
            /** Format: date-time */
            rotatedAt: string | null;
            /** Format: date-time */
            previousValidUntil: string | null;
            /** Format: date-time */
            revokedAt: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        ApiScopeInfo: {
            /** @enum {string} */
            scope: "profile:read" | "apps:read" | "apps:write" | "guests:write" | "notifications:read" | "notifications:write" | "announcements:read" | "announcements:write" | "status:read";
            label: string;
            detail: string;
        };
        CreatedApiToken: {
            token: string;
            item: components["schemas"]["ApiToken"];
        };
        NewApiToken: {
            name: string;
            scopes: ("profile:read" | "apps:read" | "apps:write" | "guests:write" | "notifications:read" | "notifications:write" | "announcements:read" | "announcements:write" | "status:read")[];
            expiresInDays: number;
        };
        RotateApiToken: {
            /** @default 24 */
            overlapHours: number;
        };
        SignInProtection: {
            turnstile: boolean;
            you: {
                address: string | null;
                trusted: boolean;
            };
            blocks: components["schemas"]["SignInBlock"][];
            networks: components["schemas"]["TrustedNetwork"][];
            rules: {
                name: string;
                label: string;
                limit: string;
            }[];
            steps: number[];
            strictDivisor: number;
        };
        SignInBlock: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            kind: "ip" | "account";
            subject: string;
            reason: string;
            reasonLabel: string;
            level: number;
            hits: number;
            /** Format: date-time */
            firstSeenAt: string;
            /** Format: date-time */
            lastSeenAt: string;
            /** Format: date-time */
            expiresAt: string;
            /** Format: date-time */
            clearedAt: string | null;
            suggestedNetwork: string | null;
        };
        TrustedNetwork: {
            /** Format: uuid */
            id: string;
            cidr: string;
            label: string;
            /** Format: date-time */
            createdAt: string;
        };
        NewTrustedNetwork: {
            cidr: string;
            label: string;
        };
        AppDirectoryApp: {
            app: {
                /** Format: uuid */
                id: string;
                name: string;
                host: string;
            };
            audiences: {
                members: boolean;
                externals: boolean;
            };
            scopes: string[];
            token: {
                /** Format: uuid */
                id: string;
                /** Format: date-time */
                rotatedAt: string | null;
                /** Format: date-time */
                previousValidUntil: string | null;
            };
        };
        AppUser: {
            sub: string;
            /** @enum {string} */
            kind: "member" | "external";
            preferred_username?: string;
            email: string;
            name?: string;
            picture?: string;
            roles?: string[];
            /** @enum {string} */
            status: "active" | "disabled" | "restricted" | "revoked" | "expired";
            canOpen: boolean;
            audiences: ("members" | "externals")[];
            /** Format: date-time */
            accessExpiresAt?: string | null;
            /** Format: date-time */
            lastSeenAt: string | null;
            /** Format: date-time */
            updatedAt: string;
        };
        AppDirectoryLookupResult: {
            users: components["schemas"]["AppUser"][];
            notFound: string[];
        };
        AppDirectoryLookup: {
            subs?: string[];
            emails?: string[];
        };
        AppDirectoryUsers: {
            users: components["schemas"]["AppUser"][];
            nextCursor: string | null;
        };
        ApplicationIconSaved: {
            /** @enum {boolean} */
            ok: true;
            /** Format: uuid */
            iconId: string;
        };
        ApplicationIconPreset: {
            /** @description A Hugeicons free icon by its export name, e.g. `Home01Icon`. */
            icon: string;
            /** @description The tile's background as #RRGGBB. The glyph colour is derived from it: a dark shade of the same hue on light colours, a light tint otherwise, at least 4.5:1. */
            color: string;
        };
        LinkIconPreset: {
            /** @description A Hugeicons free icon by its export name, e.g. `Home01Icon`. */
            icon: string;
            /** @description The tile's background as #RRGGBB, or null for none: the glyph is then drawn on the link's chip. */
            color: string | null;
            /** @description Without a background only: the glyph's #RRGGBB colour. Null or absent follows the chip's text colour (light and dark). */
            glyphColor?: string | null;
        };
        SignInDestination: {
            name: string | null;
            icon: boolean;
        };
        ProxyRoutePlannerOptions: {
            suffixes: string[];
            upstreams: {
                key: string;
                origin: string;
            }[];
            configured: boolean;
        };
        ProxyRouteDraft: components["schemas"]["ProxyRouteDraftInput"] & {
            /** Format: uuid */
            id: string;
            revision: number;
            hostname: string;
            /** @enum {string} */
            state: "DRAFT_NOT_PUBLISHED";
            upstreamOrigin: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            updatedAt: string;
        };
        ProxyRouteDraftInput: {
            name: string;
            hostnameLabel: string;
            suffix: string;
            upstreamKey: string;
        };
        ProxyRouteDraftPreview: {
            /** @enum {string} */
            baseline: "EMPTY_DRAFT" | "SAVED_DRAFT";
            baselineRevision: number | null;
            changes: {
                /** @enum {string} */
                field: "name" | "hostname" | "upstream";
                from: string | null;
                to: string;
            }[];
            targetHostname: string;
            targetUpstreamOrigin: string;
            /** @enum {string} */
            publishedState: "NOT_QUERIED";
            /** @enum {boolean} */
            wouldPublish: false;
            notChecked: ("DNS" | "TLS" | "TRAEFIK" | "UPSTREAM_REACHABILITY")[];
        };
        PreviewProxyRouteDraft: {
            name: string;
            hostnameLabel: string;
            suffix: string;
            upstreamKey: string;
            /** Format: uuid */
            id?: string;
        };
        UpdateProxyRouteDraft: {
            name: string;
            hostnameLabel: string;
            suffix: string;
            upstreamKey: string;
            expectedRevision: number;
        };
        MailboxAdminOverview: {
            domain: string;
            mailboxes: components["schemas"]["AdminMailbox"][];
            people: components["schemas"]["MailboxPerson"][];
            roles: {
                key: string;
                label: string;
            }[];
        };
        AdminMailbox: {
            /** Format: uuid */
            id: string;
            label: string;
            address: string | null;
            /** @enum {string} */
            kind: "personal" | "shared" | "quarantine";
            enabled: boolean;
            /** Format: uuid */
            ownerId: string | null;
            members: {
                /** Format: uuid */
                userId: string;
                canManage: boolean;
            }[];
            roles: {
                key: string;
                canManage: boolean;
            }[];
            messages: number;
            revision: number;
        };
        MailboxPerson: {
            /** Format: uuid */
            id: string;
            username: string;
            displayName: string;
            /** @enum {string} */
            status: "PENDING" | "ACTIVE" | "DISABLED";
        };
        CreateAdminMailbox: {
            label: string;
            /** Format: email */
            address: string;
            /** @enum {string} */
            kind: "personal" | "shared";
            /** Format: uuid */
            ownerId?: string;
            /** @default [] */
            members: {
                /** Format: uuid */
                userId: string;
                canManage: boolean;
            }[];
            /** @default [] */
            roles: {
                key: string;
                canManage: boolean;
            }[];
        };
        UpdateAdminMailbox: {
            expectedRevision: number;
            label?: string;
            enabled?: boolean;
            members?: {
                /** Format: uuid */
                userId: string;
                canManage: boolean;
            }[];
            roles?: {
                key: string;
                canManage: boolean;
            }[];
        };
        Mailbox: {
            /** Format: uuid */
            id: string;
            label: string;
            address: string;
            /** @enum {string} */
            kind: "personal" | "shared" | "quarantine";
            canManage: boolean;
            unread: number;
        };
        MailPage: {
            items: components["schemas"]["MailMessage"][];
            /** Format: uuid */
            nextCursor: string | null;
            /** Format: date-time */
            checkedAt: string;
        };
        MailMessage: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            mailboxId: string;
            recipient: string;
            from: {
                name: string;
                address: string;
            };
            subject: string;
            /** Format: date-time */
            receivedAt: string;
            body: string;
            html: string | null;
            attachments: components["schemas"]["MailAttachment"][];
            remoteContentBlocked: boolean;
            read: boolean;
            starred: boolean;
            archived: boolean;
            /** Format: date-time */
            trashedAt: string | null;
            version: number;
            stateVersion: number;
            /** @enum {string} */
            parseStatus: "parsed" | "raw_only";
        };
        MailAttachment: {
            /** Format: uuid */
            id: string;
            filename: string;
            mimeType: string;
            sizeBytes: number;
            available: boolean;
        };
        MailDeletePending: {
            /** @enum {boolean} */
            pending: true;
        };
        NotificationInbox: {
            items: components["schemas"]["Notification"][];
            /** Format: uuid */
            nextCursor: string | null;
            unread: number;
        };
        Notification: {
            /** Format: uuid */
            id: string;
            topic: string;
            /** @enum {string} */
            category: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
            title: string;
            body: string;
            url: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            readAt: string | null;
            /** Format: date-time */
            archivedAt: string | null;
        };
        NotificationUnread: {
            unread: number;
        };
        NotificationReadCount: {
            read: number;
        };
        NotificationsArchived: {
            changed: number;
        };
        NotificationLog: {
            items: {
                /** Format: uuid */
                id: string;
                topic: string;
                topicLabel: string;
                title: string;
                recipient: {
                    /** Format: uuid */
                    id: string;
                    username: string;
                    displayName: string;
                };
                /** Format: date-time */
                createdAt: string;
                channels: {
                    /** @enum {string} */
                    channel: "inbox" | "email" | "push";
                    /** @enum {string} */
                    result: "delivered" | "failed" | "skipped" | "pending";
                    reason: string | null;
                    /** Format: date-time */
                    at: string | null;
                }[];
            }[];
            /** Format: uuid */
            nextCursor: string | null;
            topics: {
                key: string;
                label: string;
            }[];
        };
        NotificationSettings: {
            categories: {
                /** @enum {string} */
                category: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
                label: string;
                hint: string;
                required: ("inbox" | "email" | "push")[];
                unavailable: ("inbox" | "email" | "push")[];
                channels: {
                    inbox: boolean;
                    email: boolean;
                    push: boolean;
                };
            }[];
            it: {
                available: boolean;
                enabled: boolean;
            };
            quietHours: components["schemas"]["QuietHours"];
            email: {
                available: boolean;
                verified: boolean;
            };
            push: {
                publicKey: string | null;
            };
            devices: components["schemas"]["PushDevice"][];
        };
        QuietHours: {
            start: number;
            end: number;
            timeZone: string;
        } | null;
        PushDevice: {
            /** Format: uuid */
            id: string;
            endpoint: string;
            label: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastSuccessAt: string | null;
            failing: boolean;
        };
        SaveNotificationSettings: {
            preferences?: {
                /** @enum {string} */
                category: "account" | "security" | "membership" | "mailbox" | "connect" | "announcements" | "alerts" | "system";
                /** @enum {string} */
                channel: "inbox" | "email" | "push";
                enabled: boolean;
            }[];
            quietHours?: components["schemas"]["QuietHours"];
            it?: boolean;
        };
        PushSubscribed: {
            /** Format: uuid */
            id: string;
        };
        PushSubscribe: {
            /** Format: uri */
            endpoint: string;
            keys: {
                p256dh: string;
                auth: string;
            };
            label: string;
        };
        NotificationActResult: {
            ok: boolean;
            title?: string;
            url?: string;
            error?: string;
        };
        NotificationAct: {
            token: string;
            action: string;
        };
        AnnouncementList: {
            items: components["schemas"]["AnnouncementSummary"][];
            unread: number;
        };
        AnnouncementSummary: {
            /** Format: uuid */
            id: string;
            title: string;
            excerpt: string;
            /** @enum {string|null} */
            category: "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST" | null;
            pinned: boolean;
            maintenance: {
                /** Format: date-time */
                start: string;
                /** Format: date-time */
                end: string;
            } | null;
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            editedAt: string | null;
            author: {
                /** Format: uuid */
                id: string;
                username: string;
                displayName: string;
            } | null;
            mine: boolean;
            read: boolean;
        };
        AnnouncementUnread: {
            unread: number;
        };
        AnnouncementOptions: {
            roles: {
                /** Format: uuid */
                id: string;
                key: string;
                name: string;
                team: boolean;
                members: number;
            }[];
            people: {
                /** Format: uuid */
                id: string;
                username: string;
                displayName: string;
            }[];
            poster: {
                canPost: boolean;
                canForceEmail: boolean;
                canPin: boolean;
                dailyLimit: number;
                canTargetAll: boolean;
            };
        };
        AnnouncementReach: {
            recipients: number;
            emailOptIn: number;
            emailVerified: number;
            pushOff: number;
        };
        AnnouncementAudience: {
            all: boolean;
            roleIds: string[];
            userIds: string[];
        };
        AnnouncementCreated: {
            /** Format: uuid */
            id: string;
            recipients: number;
        };
        AnnouncementRateLimited: {
            /** @enum {string} */
            error: "rate_limited";
            /** @enum {string} */
            scope: "hour" | "day" | "site";
            limit: number;
            /** Format: date-time */
            retryAt: string;
        };
        CreateAnnouncement: {
            title: string;
            body: string;
            /**
             * @default null
             * @enum {string|null}
             */
            category: "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST" | null;
            /** @default false */
            pinned: boolean;
            /** @default null */
            maintenance: {
                /** Format: date-time */
                start: string;
                /** Format: date-time */
                end: string;
            } | null;
            /**
             * Format: date-time
             * @default null
             */
            expiresAt: string | null;
            audience: components["schemas"]["AnnouncementAudience"];
            /** @default true */
            push: boolean;
            /**
             * @default OFF
             * @enum {string}
             */
            email: "OFF" | "OPT_IN" | "FORCED";
        };
        Announcement: components["schemas"]["AnnouncementSummary"] & {
            body: string;
            expired: boolean;
            audience: {
                all: boolean;
                roles: {
                    /** Format: uuid */
                    id: string;
                    name: string;
                }[];
                people: {
                    /** Format: uuid */
                    id: string;
                    username: string;
                    displayName: string;
                }[];
            };
            delivery: {
                push: boolean;
                /** @enum {string} */
                email: "OFF" | "OPT_IN" | "FORCED";
                recipients: number;
            };
            can: {
                edit: boolean;
                delete: boolean;
            };
        };
        UpdateAnnouncement: {
            title?: string;
            body?: string;
            /** @enum {string|null} */
            category?: "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST" | null;
            pinned?: boolean;
            maintenance?: {
                /** Format: date-time */
                start: string;
                /** Format: date-time */
                end: string;
            } | null;
            /** Format: date-time */
            expiresAt?: string | null;
        };
        AnnouncementDeletion: {
            recipients: number;
            reads: number;
            notifications: number;
            unread: number;
            pendingDeliveries: number;
        };
        AnnouncementsMarked: {
            marked: number;
        };
        AlertWebhookResult: {
            received: number;
            ignored: number;
            notified: number;
        };
        ActiveAlerts: {
            items: {
                id: string;
                /** @enum {string} */
                severity: "critical" | "warning";
                title: string;
                summary: string;
                count: number;
                /** Format: date-time */
                since: string;
            }[];
        };
        BridgeCredentialList: {
            items: components["schemas"]["BridgeCredential"][];
        };
        BridgeCredential: {
            /** Format: uuid */
            id: string;
            prefix: string;
            scopes: string[];
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            revokedAt: string | null;
            /** Format: date-time */
            lastUsedAt: string | null;
            active: boolean;
        };
        CreatedBridgeCredential: {
            token: string;
            item: components["schemas"]["BridgeCredential"];
            /** Format: date-time */
            previousValidUntil: string | null;
        };
        RotateBridgeCredential: {
            /** @default 60 */
            overlapMinutes: number;
        };
        ConnectToken: {
            access_token: string;
            /** @enum {string} */
            token_type: "Bearer";
            expires_in: number;
            /** Format: date-time */
            expires_at: string;
            resource: string;
        };
        ConnectTokenRequest: {
            /** Format: uri */
            resource: string;
        };
        ConnectTrustAnchors: {
            keyIds: string[];
        };
        ConnectDirectorySnapshot: {
            /** @enum {string} */
            kind: "snapshot";
            generation: number;
            digest: string;
            keyId: string;
            /** @description Canonical JSON (sorted keys) of {format:1, generation, keyId, users, roles, revokedSessions, machineRoutes, issuedAt}; the signature covers these exact bytes. */
            body: string;
            /** @description Ed25519 over `body`, base64url. */
            signature: string;
        };
        ConnectBridgeError: {
            error: string;
        };
        ConnectBridgeRateLimited: {
            /** @enum {string} */
            error: "rate_limited";
            retryAfter: number;
        };
        ConnectJwkSet: {
            keys: {
                [key: string]: string;
            }[];
            memberKeys: {
                [key: string]: string;
            }[];
        };
        ConnectNotifyResult: {
            accepted: string[];
            duplicates: string[];
            dropped: {
                id: string;
                /** @enum {string} */
                reason: "invalid_event" | "unknown_topic" | "unknown_recipient" | "inactive_recipient" | "muted";
            }[];
            ignoredActions: string[];
        };
        ConnectNotifyBatch: {
            events: components["schemas"]["ConnectNotifyEvent"][];
        };
        ConnectNotifyEvent: {
            id: string;
            topic: string;
            recipient: string;
            data: {
                [key: string]: unknown;
            };
            actions?: {
                id: string;
                method: string;
                url: string;
                token: string;
            }[];
        };
        ConnectLeaseRenewalResult: {
            renewed: string[];
            ignored: string[];
            /** Format: date-time */
            expiresAt: string;
        };
        ConnectLeaseRenewal: {
            routeIds: string[];
        };
        ConnectMachineEventProblem: {
            error: string;
            code: string;
            service?: string;
        };
        ConnectMachineEvent: {
            /** @enum {string} */
            type: "machine.addresses_changed";
            /** Format: uuid */
            machineId: string;
            services: {
                service: string;
                directCandidate: string | null;
            }[];
        } | {
            /** @enum {string} */
            type: "machine.removed";
            /** Format: uuid */
            machineId: string;
        } | {
            /** @enum {string} */
            type: "machine.services_changed";
            /** Format: uuid */
            machineId: string;
            policyVersion: number;
            /** Format: uuid */
            ownerUserId?: string;
            services: {
                name: string;
                publicRoute: boolean;
            }[];
        } | {
            /** @enum {string} */
            type: "service.removed";
            /** Format: uuid */
            machineId: string;
            service: string;
        };
        ConnectMachineChanges: {
            changes: components["schemas"]["ConnectMachineChange"][];
        };
        ConnectMachineChange: {
            /** Format: uuid */
            machineId: string;
            kinds: ("state" | "policy" | "services" | "access" | "requests" | "accounts" | "removed")[];
            userIds: string[];
            roleIds: string[];
        };
        ConnectRevocationsBatch: {
            revocations: {
                /** Format: uuid */
                userId: string;
                keyId: string;
                chainSeq: number;
                headHash: string;
                envelope: {
                    [key: string]: unknown;
                };
            }[];
        };
        ConnectChainRootsBatch: {
            chainRoots: {
                /** Format: uuid */
                userId: string;
                rootKeyId: string;
                generation: number;
            }[];
        };
        ConnectMeshSignerProof: {
            kid: string;
            body: string;
            signature: string;
        };
        ConnectMeshGroupApprovalRequest: {
            /** Format: uuid */
            groupId: string;
            version: number;
            groupHash: string;
            approval?: {
                /** Format: uuid */
                userId: string;
                rootKeyId: string;
                keyId: string;
                links: unknown[];
                commitment: {
                    /** @enum {string} */
                    type: "hsulab.mesh-group-commitment/1";
                    /** Format: uuid */
                    groupId: string;
                    version: number;
                    prevHash?: string;
                    nameHash: string;
                    membersRoot: string;
                };
                signature: {
                    /** @enum {string} */
                    type: "ed25519";
                    keyId: string;
                    signature: string;
                } | {
                    /** @enum {string} */
                    type: "webauthn";
                    keyId: string;
                    signature: string;
                    authenticatorData: string;
                    clientDataJSON: string;
                };
            };
        };
        ConnectMeshApprovalRequest: {
            /** Format: uuid */
            machineId: string;
            version: number;
            policyHash: string;
            approval?: {
                /** Format: uuid */
                userId: string;
                rootKeyId: string;
                keyId: string;
                links: unknown[];
                commitment: {
                    /** @enum {string} */
                    type: "hsulab.mesh-commitment/1";
                    cardHash: string;
                    policyHash: string;
                };
                signature: {
                    /** @enum {string} */
                    type: "ed25519";
                    keyId: string;
                    signature: string;
                } | {
                    /** @enum {string} */
                    type: "webauthn";
                    keyId: string;
                    signature: string;
                    authenticatorData: string;
                    clientDataJSON: string;
                };
            };
        };
        ConnectMeshSignerRequest: {
            /** Format: uuid */
            userId: string;
            rootKeyId: string;
            keyId: string;
            links: unknown[];
        };
        ConnectMeshEdgeRequest: {
            /** @enum {string} */
            kind: "gateway" | "web-terminal";
        };
        GuestSignInInfo: {
            app: {
                name: string;
                host: string;
                /** Format: uuid */
                entryId: string;
            };
            audiences: {
                members: boolean;
                externals: boolean;
            };
            optional: boolean;
            returnUrl: string;
            memberLoginUrl: string;
            welcomeText: string | null;
            contactEmail: string | null;
            /** @enum {string} */
            nameMode: "OFF" | "OPTIONAL" | "REQUIRED";
            stay: {
                choices: number[];
                default: number;
            };
            guest: {
                email: string;
                name: string | null;
            } | null;
        };
        GuestCodeSent: {
            /** @enum {boolean} */
            ok: true;
            resendAfter: number;
        };
        GuestNext: {
            /** @enum {string} */
            next: "redirect";
            /** Format: uri */
            url: string;
        } | {
            /** @enum {string} */
            next: "name";
            required: boolean;
        } | {
            /** @enum {string} */
            next: "request";
            /** @enum {string} */
            status: "none" | "pending" | "declined";
        } | {
            /** @enum {string} */
            next: "denied";
        } | {
            /** @enum {string} */
            next: "member_email";
        };
        GuestCodeError: {
            /** @enum {string} */
            error: "invalid_code" | "code_expired" | "too_many_attempts" | "invalid_flow" | "rate_limited";
            remaining?: number;
        };
        GuestLinkInfo: {
            app: string;
            email: string;
            sameBrowser: boolean;
            stay: {
                choices: number[];
                default: number;
            };
        };
        GuestMe: {
            email: string;
            name: string | null;
            /** Format: date-time */
            expiresAt: string;
            persistent: boolean;
            apps: {
                name: string;
                url: string;
                /** Format: date-time */
                expiresAt: string | null;
            }[];
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
