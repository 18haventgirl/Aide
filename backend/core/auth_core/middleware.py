"""HTTP identity dependencies. Only server-owned accounts carry privileges."""

import os
from typing import Any

from fastapi import Depends, HTTPException, Request, status
from starlette.requests import HTTPConnection

from .auth import auth_service


class AuthenticationError(HTTPException):
    def __init__(self, detail: str = "请先登录"):
        super().__init__(status.HTTP_401_UNAUTHORIZED, detail, headers={"WWW-Authenticate": "Bearer"})


class PermissionError(HTTPException):
    def __init__(self, detail: str = "权限不足"):
        super().__init__(status.HTTP_403_FORBIDDEN, detail)


def production() -> bool:
    return os.getenv("NODE_ENV", "development").lower() == "production"


def cookie_name() -> str:
    return "__Host-aide" if production() else "aide_session"


def trusted_origin(request: HTTPConnection) -> bool:
    """Compare exact origins for browser writes and WebSocket handshakes."""
    origin = request.headers.get("origin")
    if not origin:
        return request.headers.get("sec-fetch-site") not in {"cross-site", "same-site"}
    configured = os.getenv("AIDE_PUBLIC_ORIGIN", "").rstrip("/")
    if configured:
        return origin == configured
    scheme = "https" if request.url.scheme in {"wss", "https"} else "http"
    return origin == f"{scheme}://{request.headers.get('host', '')}"


def get_token_from_request(request: HTTPConnection) -> str | None:
    header = request.headers.get("authorization")
    if header is not None:
        scheme, _, token = header.partition(" ")
        return token.strip() if scheme.lower() == "bearer" else None
    return request.cookies.get(cookie_name())


def get_current_user_optional(request: Request) -> dict[str, Any] | None:
    user = auth_service.verify_token(get_token_from_request(request))
    # A different tab can replace the cookie while a form is open. The tab
    # may narrow a session to its expected owner, never select an account.
    expected = request.headers.get("x-aide-expected-user")
    if user is not None and expected is not None and str(user["user_id"]) != expected:
        raise AuthenticationError("登录账号已更换，请重新登录")
    return user


def get_current_user(request: Request) -> dict[str, Any]:
    user = get_current_user_optional(request)
    if user is None:
        raise AuthenticationError()
    return user


def verify_user_permission(user: dict[str, Any], required_permission: str | None = None) -> bool:
    return required_permission is None or (required_permission == "admin" and user.get("role") == "admin")


def require_permission(permission: str | None = None):
    def permission_checker(user: dict = Depends(get_current_user)) -> dict:
        if not verify_user_permission(user, permission):
            raise PermissionError()
        return user
    return permission_checker


CurrentUser = Depends(get_current_user)
CurrentUserOptional = Depends(get_current_user_optional)
AdminUser = Depends(require_permission("admin"))
