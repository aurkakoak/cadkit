# Connect an agent to the open model

You need an agent client that supports MCP and a project
[open in CadKit](install.md#open-your-own-project). The agent should work in
the same project checkout. The desktop connection gives it access to the
model you are viewing; the skill supplies instructions for using CadKit.

## Install the skill

From your project directory, run:

```sh
npx skills add aurkakoak/cadkit --skill cadkit
```

Choose your agent client in the installer's prompts. Start a fresh agent task
if the client discovers skills only when a task starts. The skill does not
install CadKit or automatically establish an MCP connection.

## Copy the app's connection settings

Click the **plug icon** in CadKit and copy the MCP configuration. Add it to
your agent client's MCP server settings, following that client's configuration
format. The copied values include this session's executable, project directory
and Python import reference.

For example, an installed Linux app opened on `/home/alex/enclosure` produces
a configuration of this form:

```json
{
  "mcpServers": {
    "cadkit": {
      "command": "/home/alex/.local/share/cadkit/cadkit-desktop",
      "env": { "ELECTRON_RUN_AS_NODE": "" },
      "args": [
        "--ozone-platform=headless",
        "--disable-gpu",
        "--mcp",
        "--project-dir", "/home/alex/enclosure",
        "--project", "project:PROJECT"
      ]
    }
  }
}
```

Use the configuration copied from **your** app, not these example paths. On
macOS the command is the executable inside `CadKit.app`. The installed app's
`--mcp` entry point needs no separate Node installation.

Keep the app open. The MCP process attaches to it; it does not launch a second
CAD session. A worktree at another directory is a separate session even when
its files look identical.

## Verify the connection

Select an object in the viewer, then ask your agent:

> Use the CadKit skill. Read the open app's state, confirm the project directory,
> and tell me which part I selected. Inspect it before suggesting any edits.

The first tool call should be `get_state`. Its `projectDir`, `reference`, build
status and `revision` identify the active model. The agent can then use
`inspect` with a returned component ID or Part name.

If the server says the app is not running, compare the configured directory
and project reference with the open app. If the model is rebuilding or failed,
resolve that status before exporting or evaluating an edit.

## Work with multiple agents

Each MCP connection gets a name and a separate cursor. If several agents use
one connection, give each a distinct `agent` name on every tool call. Agents
with the same explicit name share focus and feedback. For a source checkout,
the bundled Node client can reuse a name across commands without starting
Python or changing the project environment.

```sh
node /path/to/cadkit/desktop/electron/mcp-client.mjs \
  --project-dir /home/alex/enclosure --project project:PROJECT \
  --agent Mount get_state '{"query":"bracket"}'
```

**Activity** shows recent agents. Use the thumb buttons beside a name to
respond to that agent. Dismiss a stale entry to clear just its cursor and
prompt. The agent can appear again on its next call.

To follow one presenter, open **Activity** and click the camera beside the
agent's name. Other agents can still inspect, annotate and ask for feedback.
Click the same camera again to follow everyone. Turn **Follow** off to keep
control of the camera yourself. Dismissing the presenter turns Follow off.
**Take over** clears agent cursors and prompts and pauses view changes for ten
seconds. You can still inspect the model and agents can still read it.

For a fit review, ask an agent to probe a component against named obstacles
and show the results. Select a position in the colored strip to see the
proposed offset and the limiting gap, contact or overlap. The agent can read
your selected position. The model stays installed throughout the review.
Ask the agent to track the probe by name to compare the same clearances
before and after editing.

## Review alternatives

Choose **Faces**, select a face, then Shift-click another. Type an instruction
such as “Extend the boss to the second face and keep the mounting holes fixed.”
The agent can read the instruction, pick coordinates, normals and part source
location. Use **Edges** for circular rims and hole pitch.

Choose **Save check** on a fit probe to keep the clearance as a requirement.
Then try asking two agents to explore different dimensions against that same
requirement. Open **Design review** and choose **Proposals** to compare their
models, readings and changed inputs. Rotate either side to move both views.
Use **Combine** for independent changes to the same module. Choose **Apply**
and confirm to update the project. [Design review](../reference/desktop.md#design-review)
covers supported inputs, check files and the lifetime of proposals.

## Give the agent a bounded modelling task

A useful request names the intended change and the checks that matter:

> Increase the enclosure's inside height by 5 mm. Keep the lid mounting pattern
> unchanged. Run the affected checks, wait for the app to rebuild successfully,
> then show me the changed parts and explain any unresolved fit questions.

The agent edits the Python model using its normal file tools. MCP tools can
inspect, measure, select, annotate and capture the running app; they do not
provide a live parameter editor. After a successful rebuild, the agent must
read the new revision and resolve object IDs again before measuring.

Ask the agent to highlight a feature when you want to keep your current
selection, or to annotate an item when a note helps the discussion. Save
lasting decisions in the project: app annotations are session-only.

See [The edit, rebuild and inspect loop](../explanation/agent-workflow.md) for
how source, app state and agent observations relate, and the
[desktop reference](../reference/desktop.md) for tool schemas.
