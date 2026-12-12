# Primary Workbench request editor lifecycle

These sections describe the primary Workbench request editor lifecycle at `/`.

## 8. Independent request tabs

Each tab keeps its draft, saved snapshot, and execution results in memory. Opening an already open saved request focuses its tab. Changing projects within a workspace preserves open drafts. Editing the configuration marks execution evidence as potentially outdated.

A dirty tab shows a muted dot. The active editor reports Saving, Saved, Unsaved, or Save Failed. An untouched temporary tab closes directly. Close saved tabs affects only clean persisted tabs.

## 9. Manual save

Save and Ctrl+S save the current request. Save All in Request options and Ctrl+Shift+S save dirty persisted requests in the current workspace, including other opened projects. Use Save to name and place a temporary request. Sending a request executes the in-memory draft. Confirming a rename updates only the saved name.

A save advances the saved snapshot for the content actually written. Edits made while Auto Save is in progress stay in the draft. Failed saves retain the open draft and its prior saved revision.

## 10. Default Auto Save

In Account settings → Editor, select After Delay, On Focus Change, On Window Change, or Off. After Delay defaults to 1,000 ms of idle time per eligible edited tab. On Focus Change saves when focus leaves the request editor or the user switches away from the request. On Window Change saves when the browser window loses focus or the document becomes hidden. Off leaves saving to explicit actions. Only the mode and delay are stored in browser storage.

Save and Auto Save store the request as a document. Empty or unfinished URLs, partial header and query rows, and invalid JSON text can be reopened for editing. The saved payload is bounded and scrubbed of recognizable credentials. The server stores body text in the existing JSON configuration and still reads previously saved structured bodies. Send validates the request for execution, resolves variables on the server and enforces the sandbox rules.

Auto Save uses PATCH with the existing workspace, project, folder, request ID, and saved revision. The server compares the revision inside the authorized workspace write transaction and returns HTTP 409 if another editor saved first. A conflict keeps the draft and pauses Auto Save for that revision. Save as new keeps a separate copy. Reopening the request loads the current saved version. Routine Auto Save updates the editor status without a toast.

## 11. Unsaved changes

Closing a dirty saved tab offers Save, Don't Save, and Cancel using its existing destination. A temporary draft asks for its name or folder only when those values still need to be established. Multi-tab close keeps tabs open if a requested save fails and retains completed saves. Workspace switching uses the same protection. Leaving or refreshing the page invokes the browser warning while there are pending edits or a request is saving.
