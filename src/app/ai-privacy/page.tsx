/** Purpose: Explains what Studio shares when a user approves external AI processing. */

export default function AiPrivacy() {
  return <main className="mx-auto max-w-2xl space-y-4 p-6 text-sm leading-relaxed">
    <h1 className="text-xl font-semibold">Studio AI privacy</h1>
    <p>AI sends selected context to an external provider. Standard mode allows processing under the provider’s terms, including possible retention or training. Strict mode requires an eligible OpenRouter route with zero data retention and data collection disabled. SandBase is unavailable in Strict mode.</p>
    <h2 className="font-semibold">What is shared</h2>
    <p>Chat includes your message and up to six recent exchanges. Attachments can include names, request paths, field types, status codes, test evidence and selected source excerpts. Test generation includes the selected source, instructions and categories. Studio masks recognizable credentials and omits secret environment bindings. Review free text and sources for confidential data before sharing.</p>
    <h2 className="font-semibold">Your choices</h2>
    <p>Consent applies to one project, provider, privacy policy and sharing scope in this tab. Use Privacy to withdraw it or close the tab. Workspace owners can disable AI or restrict access. Conversations and proposals are saved in Studio for your account. Withdrawing consent stops future sharing and leaves earlier submissions subject to provider terms.</p>
    <p>AI proposals require your review. Saving a proposal never runs a request.</p>
  </main>;
}
