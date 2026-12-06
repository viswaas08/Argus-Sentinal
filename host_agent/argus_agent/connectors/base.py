from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List


class Connector(ABC):
    name: str = "base"
    supported_platforms: List[str] = []
    capabilities: List[str] = []

    @abstractmethod
    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    async def get_capabilities(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "connector": self.name,
            "supportedPlatforms": self.supported_platforms,
            "capabilities": self.capabilities,
        }

    @abstractmethod
    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    async def disconnect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"disconnected": True, "connector": self.name}


class ConnectorRegistry:
    def __init__(self) -> None:
        self._connectors: Dict[str, Connector] = {}

    def register(self, connector: Connector) -> None:
        self._connectors[connector.name] = connector

    def get(self, name: str) -> Connector:
        if name not in self._connectors:
            raise KeyError(f"Unknown connector '{name}'")
        return self._connectors[name]

    def list_all(self) -> List[str]:
        return sorted(self._connectors.keys())
