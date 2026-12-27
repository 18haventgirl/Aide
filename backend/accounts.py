"""Provision a local account from a trusted terminal. No password in argv or logs."""

import argparse
import getpass
import sys

from core.auth_core.auth import AuthService
from core.database_core import DatabaseClient


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("create", "reset"))
    parser.add_argument("username")
    parser.add_argument("--admin", action="store_true", help="Grant admin role at creation only")
    parser.add_argument("--password-stdin", action="store_true", help="Read a single line from a secret pipe")
    args = parser.parse_args()
    if args.admin and args.action != "create":
        parser.error("--admin is only valid when creating an account")
    password = sys.stdin.readline().rstrip("\r\n") if args.password_stdin else getpass.getpass("设置密码（至少 12 位）: ")
    if not args.password_stdin and getpass.getpass("再次输入密码: ") != password:
        parser.error("两次输入不一致")
    db = DatabaseClient()
    try:
        if not db.initialize() or not db.create_tables():
            parser.error("数据库初始化失败")
        service = AuthService(db)
        if args.action == "create":
            service.create_account(args.username, password, "admin" if args.admin else "user")
            print("本地账号已创建。")
        else:
            service.reset_password(args.username, password)
            print("已重设密码并撤销该账号的所有会话。")
    except ValueError as exc:
        parser.error(str(exc))
    finally:
        db.close()


if __name__ == "__main__":
    main()
