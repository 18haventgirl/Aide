"""
Vector Core Module for Chroma Database with OpenAI Embeddings
"""

def __getattr__(name):
    if name == "ChromaVectorClient":
        from .client import ChromaVectorClient
        return ChromaVectorClient
    raise AttributeError(name)

from .config import VectorConfig
from .models import VectorDocument, VectorQuery, VectorQueryResult, VectorDeleteFilter, VectorStats
from .utils import create_collection_name, validate_metadata, generate_document_id

__all__ = [
    "ChromaVectorClient",
    "VectorConfig", 
    "VectorDocument",
    "VectorQuery",
    "VectorQueryResult",
    "VectorDeleteFilter",
    "VectorStats",
    "create_collection_name",
    "validate_metadata",
    "generate_document_id"
] 