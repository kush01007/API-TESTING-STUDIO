/** Purpose: Checks the configured free OpenRouter model with two bounded synthetic requests. */

import { aiProvider, AiProviderError, isFree, platformCredential, platformProvider, sandModel, syntheticSandBase } from "@/ai/client";
import { assistantInstruction, assistantSchema, convertAssistantReply, publicAssistantPreview } from "@/ai/chatbot";
import { sourceEvidence, targetEvidence } from "@/ai/context";
import { convertProposal, proposalInstruction, proposalSchema } from "@/ai/testSuggestions";

async function main() {
  const sand = platformProvider() === "sandbase";
  const { key, model: configured } = platformCredential(sand ? "sandbase" : "openrouter");
  const provider = sand ? syntheticSandBase() : aiProvider;
  if (!key || !configured) throw new Error("Configure an authorized OpenRouter key and model before running this check.");
  const deadline = AbortSignal.timeout(70_000);
  const budget = await provider.test(key, deadline);
  const model = sand && configured === sandModel ? { id: sandModel, context: 8192, prompt: 0, completion: 0 } : (await provider.models(deadline)).find(({ id }) => id === configured);
  console.log(JSON.stringify({ model: configured, keyAccepted: true, keyBudgetAvailable: budget.remaining !== undefined, compatibleCatalog: Boolean(model), context: model?.context }));
  if (!model || !isFree(model)) throw new Error("The configured model is not available as a compatible free text model.");

  const workflow = process.argv.includes("--workflow");
  const api = { method: "GET", url: "{{baseUrl}}/inventory", status: 503, bodyShape: { message: "string" } };
  const source = sourceEvidence('app.get("/inventory", (req, res) => res.status(200).json({ items: [] }));');
  let preview = "", frames = 0;
  try {
    const answer = await provider.complete({ key, model, schema: assistantSchema, instruction: assistantInstruction,
      context: { question: workflow ? "Diagnose why the synthetic assertion expecting HTTP 200 failed, then propose one workflow with timeoutMs 10000 and two GET steps with ids first and second for {{baseUrl}}/inventory, each with a status 200 assertion." : "In two short sentences diagnose this synthetic HTTP 503 and propose one native GET request with a status 200 assertion. Use {{baseUrl}}/inventory.",
        attachmentEvidence: [workflow ? { ...api, assertion: { type: "status", expected: 200, actual: 503, passed: false } } : api] }, maxTokens: 1500, zeroRetention: false, signal: deadline,
      onProgress: () => { frames++; }, onPartial: (value) => { preview = publicAssistantPreview(value) || preview; } });
    const verified = convertAssistantReply(answer.content);
    console.log(JSON.stringify({ assistant: "validated", visibleStream: Boolean(preview), frames, proposals: verified.proposals.map(({ kind }) => kind), tokensReported: answer.usage.tokens !== undefined }));
  } catch (error) {
    console.log(JSON.stringify({ assistant: "failed", frames, reason: error instanceof Error ? error.message : "Unknown error", diagnostic: error instanceof AiProviderError ? error.diagnostic : undefined }));
    process.exitCode = 1;
    return;
  }

  if (workflow) return;
  try {
    const target = targetEvidence({ method: "GET", url: "{{baseUrl}}/inventory" });
    const categories = ["Happy path"];
    const generated = await provider.complete({ key, model, schema: proposalSchema, instruction: proposalInstruction,
      context: { source: "source", sourceContext: { excerpt: source }, targets: [target.evidence], base: "{{baseUrl}}", limit: 1, categories,
        instructions: "Generate one happy-path case for the described GET route with an expected HTTP 200 status. Keep the output short." },
      maxTokens: 1500, zeroRetention: false, signal: deadline });
    const verified = convertProposal(generated.content, [target], "{{baseUrl}}", 1, categories);
    console.log(JSON.stringify({ generation: "validated", sourceExcerpt: Boolean(source), cases: verified.cases.length, tokensReported: generated.usage.tokens !== undefined }));
  } catch (error) {
    console.log(JSON.stringify({ generation: "failed", reason: error instanceof Error ? error.message : "Unknown error", diagnostic: error instanceof AiProviderError ? error.diagnostic : undefined }));
    process.exitCode = 1;
  }
}

void main().catch((error) => { console.log(error instanceof Error ? error.message : "OpenRouter check could not start."); process.exitCode = 1; });
