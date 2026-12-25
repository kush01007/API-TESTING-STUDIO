/** Purpose: Supplies deterministic OpenRouter responses to a temporary browser-verification server. */

if (process.env.STUDIO_FIXTURE_ENV_PATH) process.loadEnvFile(process.env.STUDIO_FIXTURE_ENV_PATH);
const realFetch = globalThis.fetch;
const model = "fixture/structured-test:free";
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname !== "openrouter.ai") return realFetch(input, init);
  if (url.pathname === "/api/v1/models") return Response.json({ data: [{
    id: model, context_length: 65536, supported_parameters: ["structured_outputs"], pricing: { prompt: "0", completion: "0", request: "0" },
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  }] });
  if (url.pathname === "/api/v1/key") return Response.json({ data: { label: "fixture" } });
  if (url.pathname !== "/api/v1/chat/completions") return Response.json({}, { status: 404 });
  const body = JSON.parse(init.body);
  const shared = body.messages[1].content;
  if (/fixture-private-key|fixture@example\.test|https:\/\/example\.com/i.test(shared) || body.provider.max_price.prompt !== 0) {
    return Response.json({}, { status: 400 });
  }
  if (body.response_format.json_schema.schema.properties.answer) {
    const question = JSON.parse(shared).question;
    const answer = JSON.stringify({ answer: "The fixture request is ready for review.\n\n```json\n{\"expected\":200}\n```",
      proposals: [{ kind: "request", title: "Assistant health check", summary: "A read-only check for the health endpoint.",
        json: JSON.stringify({ method: "GET", url: "{{baseUrl}}/health" }) }] });
    const encoder = new TextEncoder();
    const frame = (value) => encoder.encode(`data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`);
    const split = answer.indexOf("```");
    let timer;
    return new Response(new ReadableStream({
      start(controller) {
        const stop = () => { clearTimeout(timer); controller.error(init.signal.reason); };
        init.signal.addEventListener("abort", stop, { once: true });
        controller.enqueue(frame({ model, choices: [{ delta: { content: answer.slice(0, split) } }] }));
        timer = setTimeout(() => {
          init.signal.removeEventListener("abort", stop);
          controller.enqueue(frame({ model, choices: [{ delta: { content: answer.slice(split) }, finish_reason: "stop" }] }));
          controller.enqueue(frame({ model, choices: [], usage: { total_tokens: 75, cost: 0 } }));
          controller.enqueue(frame("[DONE]")); controller.close();
        }, question.includes("wait for cancellation") ? 15_000 : 1200);
      },
      cancel() { clearTimeout(timer); },
    }), { headers: { "Content-Type": "text/event-stream" } });
  }
  const { source } = JSON.parse(shared);
  return Response.json({ model, usage: { total_tokens: 100, cost: 0 }, choices: [{ finish_reason: "stop", message: {
    content: JSON.stringify({ endpoints: source === "source" ? [{ method: "GET", path: "/", name: "Example root",
      evidence: "The handler declares GET for the root route.", assumption: "The runtime server URL comes from the workspace." }] : [],
    cases: [{ name: "Successful response", category: "Happy path", description: "Check the documented success response.",
      expected: "A success response with HTTP 200.", assumption: "", endpoint: 0, removeAuth: false, bodyJson: "",
      assertionsJson: JSON.stringify([{ type: "status", expected: 200 }]) }], gaps: ["Only the supplied success behavior was covered."] }),
  } }] });
};
