"""Account login, session renewal and immediate logout for web and API clients."""

import threading
import time
from collections import OrderedDict, deque

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from core.auth_core import CurrentUser, CurrentUserOptional, Token, auth_service, invalid_credentials_response, success_response
from core.auth_core.middleware import AuthenticationError, cookie_name, get_token_from_request, production

auth_router = APIRouter(prefix="/auth", tags=["认证"])


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=1, max_length=64)
    password: SecretStr = Field(min_length=1, max_length=256)


class LoginBudget:
    """Bound memory, work per source and simultaneous Argon2 allocations per process."""

    def __init__(self, limit=12, window=60, capacity=4096):
        self.limit, self.window, self.capacity = limit, window, capacity
        self.hits = OrderedDict()
        self.lock = threading.Lock()

    def allow(self, address: str) -> bool:
        now = time.monotonic()
        with self.lock:
            hits = self.hits.setdefault(address, deque())
            self.hits.move_to_end(address)
            if len(self.hits) > self.capacity:
                self.hits.popitem(last=False)
            while hits and hits[0] <= now - self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            return True


_budget = LoginBudget()
_slots = threading.BoundedSemaphore(3)


def _issued(token: Token, browser: bool):
    data = token.model_dump()
    if browser:
        # Client-side session hints must never confer authority.
        data.pop("access_token")
        data["token_type"] = "cookie"
    response = success_response(data, "登录状态已更新")
    if browser:
        response.set_cookie(cookie_name(), token.access_token, max_age=token.expires_in,
                            secure=production(), httponly=True, samesite="strict", path="/")
    response.headers["Cache-Control"] = "no-store"
    return response


@auth_router.post("/login")
def login(request: Request, login_request: LoginRequest):
    address = request.client.host if request.client else "unknown"
    if not _budget.allow(address) or not _slots.acquire(blocking=False):
        raise HTTPException(429, "登录请求过多，请稍后再试", headers={"Retry-After": "60"})
    try:
        token = auth_service.login(login_request.username, login_request.password.get_secret_value())
        if not token:
            return invalid_credentials_response("用户名或密码错误")
        browser = request.headers.get("x-aide-session") == "cookie" or "origin" in request.headers
        if browser:
            auth_service.logout(request.cookies.get(cookie_name()))
        return _issued(token, browser)
    finally:
        _slots.release()


@auth_router.post("/logout")
def logout(request: Request, response: Response, _user: dict | None = CurrentUserOptional):
    auth_service.logout(get_token_from_request(request))
    response.delete_cookie(cookie_name(), path="/", secure=production(), httponly=True, samesite="strict")
    return {"success": True, "message": "已退出"}


@auth_router.post("/refresh")
def refresh_token(request: Request, _user: dict = CurrentUser):
    token = get_token_from_request(request)
    refreshed = auth_service.refresh_token(token) if token else None
    if refreshed is None:
        raise AuthenticationError()
    return _issued(refreshed, "authorization" not in request.headers)


@auth_router.get("/me")
def get_current_user_info(current_user: dict = CurrentUser):
    return {"success": True, "user_info": current_user}
