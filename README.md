# Task Launcher

Turn GitHub issues into active coding sessions, right from Orca’s sidebar. Choose an issue,
give your agent a prompt, and start working in a dedicated branch and worktree.

![Task Launcher in dark and light themes](assets/cover.png)

## Features

- **Browse issues in Orca.** See open GitHub issues for your selected project, or pick any other project from the dropdown in **Issues**, without switching apps.
- **Start work with one click.** Launch your default coding agent in a dedicated branch and worktree linked to the issue.
- **Make prompts your own.** Save a separate prompt template for each project to guide how your agent approaches the work.
- **Use your prompt from Tasks too.** Starting an issue from Orca’s Tasks view fills the agent’s input with your template, ready to edit.
- **Find what matters.** Filter by session, label, issue type, assignee, milestone or author, and by status and size when you use GitHub Projects. Search by title, number or label, and choose how the list groups and sorts.
- **Keep track of progress.** See each started issue’s agent sessions by name, with their worktree and branch, and jump straight into the one at work.
- **See every open session.** The Sessions section lists each agent session open in Orca, in any project, whether an issue started it or not, and the Bots section above it lists your Orca bots with theirs. Press one to open it. Press the star beside a session or a bot to keep it in the Favourites at the top. Right-click a session to rename it, in Orca too. Press New to start one in any project, with the agent and first message you choose. Press a section's title bar to open or close it.
- **Bring in GitHub Projects.** Choose which available board fields appear alongside your issues.
- **Run your commands.** Save what you often run in a project, one step or several in order, and run it with one click, whichever project is selected. See what is running, open its URL or terminal, and stop it.
- **Match your Orca theme.** The panel takes its background and text colours from the theme you use. The sun or moon at the bottom left switches it between light and dark.

## Get started

Requires **Orca 1.4.268+** and **GitHub CLI (`gh`)** signed in with access to your repository.

Install Task Launcher from the Orca community catalog:

- [Plugin page](https://onorca.dev/plugins/rr235/orca-task-launcher)

Orca asks to add the community catalog if you haven’t yet. Review the requested access, then
press **Install**. Orca keeps it updated.

Once installed:

1. In Orca’s left sidebar, select a workspace of a project whose repository is on GitHub.
2. Open **Task Launcher**, the rocket panel in the right sidebar.
3. Set your template with the pencil icon beside the project in **Issues** and press **Start** (the play button) on an issue.

Your agent receives the prompt and starts in the linked worktree.

## Your prompt, every time

Templates save automatically for each project. Start with `Complete {{issue_url}}`, or add
your own instructions:

```text
Work on {{issue_url}}.
Follow the repository instructions, run the relevant checks,
and summarize your changes.
```

| Variable | Value |
| --- | --- |
| `{{issue_url}}` | Link to the issue |
| `{{issue_number}}` | Issue number |
| `{{repo}}` | Repository as `owner/name` |

## GitHub Projects

Task Launcher works without GitHub Projects. If your issues are on a project board, you can show
its fields on each issue. A Status or Size field also filters and groups the list. This needs the
`read:project` scope on your `gh` sign-in:

```sh
gh auth refresh -s read:project
```

## Commands

A command is one or more steps that run in order in one Orca terminal, in the project's main checkout.

1. Press **New** in the **Commands** bar at the bottom of the panel.
2. Choose the project, a name, a colour and the steps.
3. Optionally, add the URL it serves. Without one, it is read from the server's output.
4. Press **Create**, then **Run**.

Commands of one project share a tab, split horizontally or vertically, unless you choose
**New tab**. Press a command's icon to change its colour, or the gear in the **Commands** bar to edit,
reorder and delete commands.

A green dot marks a running command. Finding a server that was started outside Task Launcher needs
`lsof` and `ps`, which macOS includes; Commands are not tested on Linux or Windows yet.

## What it runs

Task Launcher runs code on your machine, so Orca asks you to approve it. It:

- reads issues and board fields with `gh`, signed in as you
- creates and opens worktrees with the Orca CLI (`orca-ide` on Linux)
- brings a terminal session to the front, which needs Orca's permission to open workspaces and focus
  their terminals; a chat session opens its worktree, since Orca has no way yet to focus a chat tab
- runs your saved commands in Orca terminals, reads those terminals' output for the server's URL,
  and finds which one serves a port with `lsof` and `ps`
- shows your projects' icons from Orca, and downloads the ones that are a GitHub or website picture
- reads the pictures you gave your Orca bots from the bots' own folders, to show them beside their names
- reads your default agent from Orca’s settings; with none set, it uses the first agent `orca agent installed` lists
- reads how many tabs each workspace has open from Orca's saved state, never their names or contents,
  to mark a chat that shares its workspace with other tabs
- fills in your template when an agent starts from the Tasks view (not on Windows)

It shows all open issues of a project, up to 2,000, and filters across all of them.

## Development

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .
```

## License

[MIT](LICENSE)
