# Task Radar

Your sessions, bots, GitHub issues and saved commands in one panel of Orca's sidebar.

![The bots, sessions, favourites, prompt templates and saved commands of Task Radar](assets/cover.png)

## Features

- **Issues:** browse, search and filter a project's open GitHub issues, and start one in its own branch and worktree with one click.
- **Prompt templates:** save the prompt your agent starts with, for each project. It also fills in when you start an issue from Orca's Tasks view.
- **Sessions and Bots:** see every agent session open in Orca, and your Orca bots. Press one to open it, right-click a session to rename it, drag it to reorder, or press **New** to start one in any project. A bold name has something you have not opened yet, and an orange count says how many sessions wait for you.
- **Favourites:** star a session or a bot to keep it at the top, and drag to reorder.
- **Commands:** save what you often run in a project, and run it with one click.
- **Feedback:** report a bug or request a feature without leaving Orca, with the rocket and bug buttons at the bottom of the panel.
- **Themes:** the panel follows your Orca theme, in light or dark.

## Get started

Requires **Orca 1.4.274+** and **GitHub CLI (`gh`)** signed in with access to your repository.

1. Install Task Radar from its [plugin page](https://onorca.dev/plugins/rr235/orca-task-radar) in the Orca community catalog.
2. In Orca's left sidebar, select a workspace of a project whose repository is on GitHub.
3. Open **Task Radar**, the radar panel in the right sidebar.
4. Press the play button on an issue to start it.

## Prompt templates

Press the pencil icon beside the project in **Issues** to edit its template:

```text
Work on {{issue_url}}.
Follow the repository instructions and run the relevant checks.
```

You can use `{{issue_url}}`, `{{issue_number}}` and `{{repo}}` (as `owner/name`).

## GitHub Projects (optional)

To show your board's fields on each issue, and filter and group by Status and Size, let `gh` read them:

```sh
gh auth refresh -s read:project
```

## Commands

Press **New** in the **Commands** bar, then choose a project and the steps to run in order, in its
main checkout. A running command has buttons to open its URL and stop it. Drag a command to reorder
it. To edit or delete one, hover over it and press the pencil in place of its icon.

Commands are not tested on Linux or Windows yet.

## What it runs

Task Radar runs code on your machine, so Orca asks you to approve it. It:

- reads issues and board fields with `gh`, signed in as you
- posts a bug report or feature request to this repository, as your GitHub account, only when you press **Send** or Cmd/Ctrl+Enter in its form. A bug report includes your Task Radar, Orca and system versions
- checks whether you starred this repository when you open the star popup, and stars it as your GitHub account only when you press **Star on GitHub**
- creates and opens worktrees, and starts, renames and focuses sessions, through Orca
- runs your saved commands in Orca terminals, and finds their URLs from the terminal output, `lsof` and `ps`
- reads your projects and their icons, sessions, default agent, bot pictures and the first line of each bot's Soul from Orca
- counts the open tabs of each workspace, without reading their names or contents
- downloads project icons that are a GitHub or website picture
- fills in your template when an agent starts from the Tasks view (not on Windows)

## Development

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .
```

## License

[MIT](LICENSE)
