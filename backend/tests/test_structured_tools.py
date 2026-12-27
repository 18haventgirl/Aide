"""Compatibility mode must pass the real SDK's guardrails and invocation path."""
import json
import unittest

import httpx
from agents import Agent, Runner, function_tool
from agents.exceptions import ModelBehaviorError
from openai import AsyncOpenAI

from agent.structured_tools import StructuredToolModel, _decision


class StructuredToolTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.requests = []
        self.results = []
        self.calls = []
        self.client = AsyncOpenAI(base_url="http://127.0.0.1:1/v1", api_key="synthetic",
                                  max_retries=0, http_client=httpx.AsyncClient(transport=httpx.MockTransport(self.serve)))
        self.addAsyncCleanup(self.client.close)
        self.model = StructuredToolModel("test-structured", self.client)

        @function_tool
        async def echo(word: str) -> str:
            self.calls.append(word)
            return "fixture-data"

        self.worker = Agent(name="Worker", model=self.model, tools=[echo])
        self.router = Agent(name="Router", model=self.model, handoffs=[self.worker])

    def serve(self, request):
        packet = json.loads(request.content)
        self.requests.append(packet["messages"])
        assert "tools" not in packet and "tool_choice" not in packet
        assert packet["stream"] and request.url.host == "127.0.0.1"
        text, finish = self.results.pop(0)
        def chunk(part, end):
            return "data: " + json.dumps({
                "id": "s", "model": "test-structured", "object": "chat.completion.chunk", "created": 10,
                "choices": [{"index": 0, "delta": {"content": part}, "finish_reason": end}],
            }) + "\n\n"
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"},
                              text=chunk(text[:3], None) + chunk(text[3:], finish) + "data: [DONE]\n\n")

    async def test_real_handoff_action_and_final_stream(self):
        self.results = [
            ('{"call":"transfer_to_worker","arguments":{}}', "stop"),
            ('{"call":"echo","arguments":{"word":"sample"}}', "stop"),
            ('{"answer":"已处理。"}', "stop"),
        ]
        run = Runner.run_streamed(self.router, input="虚构测试")
        deltas, types = [], []
        async for event in run.stream_events():
            if event.type == "raw_response_event" and event.data.type == "response.output_text.delta":
                deltas.append(event.data.delta)
            if event.type == "run_item_stream_event":
                types.append(event.item.type)
        self.assertEqual(self.calls, ["sample"])
        self.assertEqual(deltas, ["已处理。"])
        self.assertEqual(run.final_output, "已处理。")
        self.assertTrue({"handoff_output_item", "tool_call_item", "tool_call_output_item"} <= set(types), types)
        self.assertIn("fixture-data", self.requests[-1][1]["content"])
        self.assertEqual(len(self.requests), 3)

    async def test_unfinished_or_malformed_stream_never_calls_tools(self):
        for data, finish in [
            ('{"call":"echo","arguments":{"word":"x"}}', None),
            ('{"call":"echo","arguments":{"word":"x"}}', "length"),
            ('{"call":"other","arguments":{}}', "stop"),
            ('{"call":"echo","arguments":{"word":12}}', "stop"),
            ('{"call":"echo","arguments":{"word":"x","user_id":7}}', "stop"),
            ('{"call":"echo","arguments":{"word":"x","word":"y"}}', "stop"),
            ('{"call":"echo","arguments":{"word":"x"},"answer":"ok"}', "stop"),
            ('Sure! {"call":"echo","arguments":{"word":"x"}}', "stop"),
        ]:
            self.results = [(data, finish)]
            with self.subTest(data=data, reason=finish), self.assertRaises(ModelBehaviorError):
                await Runner.run(self.worker, input="虚构测试")
        self.assertEqual(self.calls, [])
        self.assertEqual(len(self.requests), 8, "Invalid decisions must not incur automatic retries")

    def test_an_answer_string_cannot_invoke_a_function(self):
        result = _decision(json.dumps({"answer": '{"call":"echo","arguments":{"word":"x"}}'}), {})
        self.assertEqual(result.type, "message")
        self.assertEqual(self.calls, [])
