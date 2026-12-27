"""Read a single local account for domain services. No public user directory."""

from dataclasses import dataclass

from service.models.account import Account


@dataclass(frozen=True)
class LocalUser:
    id: int
    username: str

    @property
    def name(self):
        return self.username


class UserService:
    def __init__(self, db_client=None):
        self.db_client = db_client

    def get_user(self, user_id: int) -> LocalUser | None:
        from service.service_manager import service_manager
        db = self.db_client or service_manager.get_db_client()
        with db.get_session() as session:
            account = session.get(Account, user_id)
            return LocalUser(account.id, account.username) if account and account.enabled else None

    def validate_user_exists(self, user_id: int) -> bool:
        return self.get_user(user_id) is not None

    def get_user_summary(self, user_id: int) -> dict:
        user = self.get_user(user_id)
        return {"id": user.id, "name": user.name, "username": user.username} if user else {}
