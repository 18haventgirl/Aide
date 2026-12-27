"""
全局服务管理器

统一管理数据库连接和服务实例，提高性能
"""

import logging
import os
from typing import Optional, Dict, Any, TYPE_CHECKING
from threading import RLock
from core.database_core import DatabaseClient
if TYPE_CHECKING:
    from core.vector_core import ChromaVectorClient
from core.auth_core.auth import AuthService


class ServiceManager:
    """全局服务管理器"""
    
    def __init__(self):
        self._lock = RLock()
        self._db_client: Optional[DatabaseClient] = None
        self._vector_client: Optional["ChromaVectorClient"] = None
        self._auth_service: Optional[AuthService] = None
        self._services: Dict[str, Any] = {}
        
        self._initialized = False
        self._logger = logging.getLogger(__name__)
    
    def initialize(self) -> bool:
        """初始化服务管理器"""
        if self._initialized:
            return True
            
        with self._lock:
            try:
                # 初始化数据库客户端
                self._db_client = DatabaseClient()
                if not self._db_client.initialize() or not self._db_client.create_tables():
                    raise RuntimeError("Database unavailable")
                
                # 初始化向量数据库客户端
                try:
                    self._vector_client = None
                    if os.getenv("AIDE_ENABLE_NOTE_EMBEDDINGS", "false").lower() == "true":
                        from core.vector_core import ChromaVectorClient, VectorConfig
                        self._vector_client = ChromaVectorClient(VectorConfig.from_env())
                except Exception as e:
                    self._logger.warning(f"向量数据库初始化失败: {e}")
                    self._vector_client = None
                
                # 初始化认证服务
                self._auth_service = AuthService()
                
                self._initialized = True
                self._logger.info("服务管理器初始化成功")
                return True
                
            except Exception as e:
                self._logger.error(f"服务管理器初始化失败: {e}")
                return False
    
    def get_db_client(self) -> Optional[DatabaseClient]:
        """获取数据库客户端（单例）"""
        if not self._initialized:
            self.initialize()
        return self._db_client
    
    def get_vector_client(self) -> Optional["ChromaVectorClient"]:
        """获取向量数据库客户端（单例）"""
        if not self._initialized:
            self.initialize()
        return self._vector_client
    
    def get_auth_service(self) -> Optional[AuthService]:
        """获取认证服务（单例）"""
        if not self._initialized:
            self.initialize()
        return self._auth_service
    
    def get_service(self, service_name: str, service_class=None, **kwargs):
        """获取服务实例（单例）"""
        if service_name not in self._services:
            if service_class is None:
                raise ValueError(f"服务 {service_name} 未注册且未提供服务类")
            
            with self._lock:
                if service_name not in self._services:
                    # 为服务传入共享的数据库客户端
                    if hasattr(service_class, '__init__'):
                        import inspect
                        sig = inspect.signature(service_class.__init__)
                        if 'db_client' in sig.parameters:
                            kwargs['db_client'] = self.get_db_client()
                        if 'vector_client' in sig.parameters:
                            kwargs['vector_client'] = self.get_vector_client()
                    
                    self._services[service_name] = service_class(**kwargs)
                    self._logger.info(f"创建服务实例: {service_name}")
        
        return self._services[service_name]
    
    def clear_cache(self):
        # The former token cache could outlive a logout. Only clear derived state.
        with self._lock:
            self._services.clear()

    def clear_expired_cache(self):
        from core.auth_core.auth import now_utc
        from service.models.account import LoginSession
        with self.get_db_client().get_session() as session:
            session.query(LoginSession).filter(LoginSession.expires_at <= now_utc()).delete()
            session.commit()

    def get_stats(self) -> dict:
        return {"initialized": self._initialized, "db_client_active": self._db_client is not None,
                "vector_client_active": self._vector_client is not None, "services_count": len(self._services)}

    def close(self):
        """关闭服务管理器"""
        with self._lock:
            # 关闭数据库连接
            if self._db_client:
                try:
                    self._db_client.close()
                    self._logger.info("数据库连接已关闭")
                except Exception as e:
                    self._logger.error(f"关闭数据库连接失败: {e}")
            
            # 关闭向量数据库连接
            if self._vector_client:
                try:
                    # 尝试关闭，如果没有close方法则忽略
                    if hasattr(self._vector_client, 'close'):
                        getattr(self._vector_client, 'close')()
                    self._logger.info("向量数据库连接已关闭")
                except Exception as e:
                    self._logger.error(f"关闭向量数据库连接失败: {e}")
            
            # 清理缓存
            self.clear_cache()
            
            # 清理服务实例
            self._services.clear()
            
            self._db_client = None
            self._vector_client = None
            self._initialized = False
            self._logger.info("服务管理器已关闭")


# 全局服务管理器实例
service_manager = ServiceManager()
