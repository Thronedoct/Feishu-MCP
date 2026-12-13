import unittest
from types import SimpleNamespace

from integrations.astrbot_plugin_feishu_access.access import filter_tools, select_mode


class AccessTest(unittest.TestCase):
    def test_identity_precedence(self):
        config = {"groups": ["bot:g=readonly"], "users": ["bot:u=none"]}
        event = SimpleNamespace(
            is_admin=lambda: False, get_platform_id=lambda: "bot",
            get_group_id=lambda: "g", get_sender_id=lambda: "u",
        )
        self.assertEqual(select_mode(config, event), "none")
        event.get_sender_id = lambda: "other"
        self.assertEqual(select_mode(config, event), "readonly")
        event.is_admin = lambda: True
        self.assertEqual(select_mode(config, event), "full")

    def test_fresh_copy_for_each_request(self):
        def tool(name, server="docs"):
            return SimpleNamespace(mcp_server_name=server, mcp_tool=SimpleNamespace(name=name))
        original = SimpleNamespace(tools=[
            tool("read_feishu_resource"), tool("delete_feishu_bitable_records"),
            tool("get_feishu_authorization_url"), tool("write", "other")
        ])
        self.assertEqual(len(filter_tools(original, "docs", "none").tools), 1)
        self.assertEqual(len(filter_tools(original, "docs", "readonly").tools), 2)
        self.assertEqual(len(original.tools), 4)
