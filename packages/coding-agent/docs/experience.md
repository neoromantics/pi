# Experience

When one step fails late in a task, Pi can remind the model which earlier steps worked. When a similar task comes up in another session, Pi can suggest a saved method and let the model decide whether it still applies.

The CLI loads the built-in extension automatically. From the root of the Pi checkout, start a session with `./pi-test.sh`. For work across clients, use a fresh session per client and start with `./pi-test.sh --experience-scope <client-alias>`. Replace the placeholder with a stable, non-sensitive label. Use the same working directory and label to recall those methods later.

## What happens during work

1. On a user prompt, Pi searches saved goals and conditions locally. The model sees up to three titles, IDs and execution counts. It can read a method for its conditions, steps, rationale, verification and exceptions.
2. Pi reconstructs recent actions from the active session branch. It folds repeated observations, skips tool discovery and simple shell waits, and keeps up to twelve steps. An error, unfinished nested call or incomplete script trace breaks the sequence, even when the outer tool returned normally.
3. After two distinct steps, Pi can remind the model once per request to check the effect. The model decides whether the evidence warrants a checkpoint, a reusable procedure or neither. A checkpoint keeps the observation, optional next step, tool names and source entry IDs in the session.
4. A later failure can bring the last checkpoint back into view. After compaction, branch navigation or resume, Pi supplies a short account of prior progress. It labels unconfirmed tool sequences separately. The model must check the current state before continuing.

If a useful sequence went unrecorded, ask Pi immediately after that request to **remember the part that worked and explain how to verify it**. The model can use `previous: true` before starting new work. This can recover a clean segment before an interruption or turn a session checkpoint into a procedure. It does not mine older sessions.

## Inspect and manage

| Command | Result |
| --- | --- |
| `/experience` | Show recent progress, the latest reported business outcome, the active scope and recent methods. |
| `/experience save [focus]` | Ask the model to save what worked in the last run as a procedure. Pi checks first that the run has a clean sequence of two distinct steps. Run it before starting new work. |
| `/experience load [id or words]` | Pick a method and have the model read it. `/experience load <id> <task>` also applies it to the task. Without arguments, choose from the list. |
| `/experience search <words>` | Look up methods, including ones whose last reported attempt failed. |
| `/experience show <id>` | Read the method and any recent execution evidence for it on this branch. |
| `/experience forget <id>` | Remove a method after confirmation. Existing session history stays intact. |

Both `save` and `load` send an ordinary message, so the model does the work through the `experience` tool and Pi's usual tool controls apply. The model uses the `experience` tool. After reading a method, it can report `record` or `failed` with its ID and fresh evidence. A failure hides the method from automatic suggestions until a later reported success. Execution counts break ties in search. A separate `outcome` records business results on this branch and leaves execution counts unchanged. The counts reflect model reports, which can be wrong.

## Boundaries

- The extension adds context to scheduled requests. It starts no background model calls, replays no actions, grants no permissions and creates no skills. Using the memory tool takes ordinary agent turns and remains subject to Pi's tool controls.
- In a trusted project with session persistence, the most recently updated 100 methods per scope live in `<agent-dir>/experience/<hash>.json`. The hash uses the working directory and optional label. The default label is shared across sessions in that directory. With `--no-session` or without project trust, the procedure library stays in memory for that session.
- Only general method text, IDs, counts, last result and update time belong in the library. Pi filters common sensitive patterns. Free text can still contain private information. Keep account identifiers, customer details, credentials and client-specific evidence out of reusable methods.
- A scope separates procedure lookups. Pi still has the conversation and tool history of any session you resume. Use separate sessions for separate clients. `--no-experience` disables new capture and recall without deleting history.

See [Pi's extension API](https://docs.pi.dev/latest/extensions) for session state, tool registration and request context hooks.
