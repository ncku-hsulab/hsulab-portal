# pip install "pyjwt[crypto]"
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import jwt

ISSUER = os.environ.get("HSULAB_ISSUER", "https://portal.hsulab.net")
# Your route's own host. Configure it; never take it from the request.
AUDIENCE = os.environ.get("APP_HOST", "example.apps.hsulab.net")
# Caches the key set; an unknown kid (after a key rotation) triggers one refetch.
JWKS = jwt.PyJWKClient(
    os.environ.get("HSULAB_JWKS_URL", f"{ISSUER}/.well-known/hsulab-gateway-keys.json"),
    lifespan=300,
)


def hsulab_identity(headers):
    """The verified identity claims, or None. Read no X-Auth-Request-* header before this."""
    token = headers.get("X-HsuLab-Identity")
    if not token:
        return None
    try:
        key = JWKS.get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            key.key,
            algorithms=["ES256"],
            issuer=ISSUER,
            audience=AUDIENCE,
            leeway=5,
            options={"require": ["iss", "aud", "iat", "exp"]},
        )
    except jwt.PyJWTError:
        return None


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        identity = hsulab_identity(self.headers)
        status, body = (
            (401, {"error": "unauthenticated"})
            if identity is None
            else (
                200,
                {
                    "user": identity.get("sub"),  # absent for service tokens
                    "username": identity.get("preferred_username"),
                    "roles": identity.get("roles", []),
                    "token": identity.get("token_kind"),
                },
            )
        )
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())


ThreadingHTTPServer(("", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
