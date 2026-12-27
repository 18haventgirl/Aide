"""Exercise stored chat order, deletion and conversation ownership."""

from datetime import datetime
import tempfile
import unittest
from pathlib import Path

from core.database_core.client import DatabaseClient
from core.database_core.config import DatabaseConfig
from service.models.chat_message import ChatMessage
from service.models.conversation import Conversation
from service.services.conversation_service import ConversationService
from service.services.chat_message_service import ChatMessageService


class ChatHistoryTests(unittest.TestCase):
    def test_second_precision_pages_have_a_stable_tiebreaker(self):
        with tempfile.TemporaryDirectory() as directory:
            config = DatabaseConfig()
            config.db_type = "sqlite"
            config.sqlite_path = str(Path(directory) / "messages.db")
            database = DatabaseClient(config)
            self.assertTrue(database.initialize())
            try:
                self.assertTrue(database.create_tables())
                service = ChatMessageService(database)
                with database.get_session() as session:
                    stamp = datetime(2026, 10, 1, 12, 0)
                    for role, content in [("human", "stop"), ("human", "new"), ("ai", "answer")]:
                        session.add(ChatMessage(conversation_id=7, conversation_id_str="fast",
                                                sender_type=role, content=content, created_at=stamp))
                    session.commit()
                for fetch, key in [(service.get_conversation_messages, 7),
                                   (service.get_conversation_messages_by_id_str, "fast")]:
                    rows = fetch(key, limit=2) + fetch(key, offset=2, limit=2)
                    self.assertEqual([m.content for m in rows], ["answer", "new", "stop"])
                    self.assertEqual([m.content for m in fetch(key, order_desc=False)], ["stop", "new", "answer"])
            finally:
                database.close()


class ConversationDeletionTests(unittest.TestCase):
    def test_owned_conversation_deletion_removes_messages(self):
        with tempfile.TemporaryDirectory() as directory:
            config = DatabaseConfig()
            config.db_type = "sqlite"
            config.sqlite_path = str(Path(directory) / "test.db")
            database = DatabaseClient(config)
            self.assertTrue(database.initialize())
            self.assertTrue(database.create_tables())
            service = ConversationService(database)
            with database.get_session() as session:
                conversation = Conversation(user_id=7, id_str="medical-test", title="研究测试")
                session.add(conversation)
                session.flush()
                session.add(ChatMessage(conversation_id=conversation.id, conversation_id_str="medical-test",
                                        sender_type="human", content="合成健康问题"))
                session.commit()
            self.assertFalse(service.delete_conversation_by_id_str("medical-test", user_id=8))
            with database.get_session() as session:
                self.assertEqual(session.query(ChatMessage).count(), 1)
            self.assertTrue(service.delete_conversation_by_id_str("medical-test", user_id=7))
            with database.get_session() as session:
                self.assertEqual(session.query(Conversation).count(), 0)
                self.assertEqual(session.query(ChatMessage).count(), 0)
            database.close()


if __name__ == "__main__":
    unittest.main()
