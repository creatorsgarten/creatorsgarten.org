# Editing the wiki with an agent

`contentsgarten.py` lets an agent edit the live wiki from a Python script, on behalf of a person.

```bash
curl -fO https://creatorsgarten.org/contentsgarten.py
python3 contentsgarten.py   # shows the full guide
```

It is one file with no dependencies. It needs Python 3.8 or later, and access to `creatorsgarten.org` only.

## ◆ Edit a page

```python
from contentsgarten import wiki

with wiki.page("Events/bkkjs25", summary="Add the venue") as page:
    page.content = page.content.replace("TBA", "One Bangkok")
```

| What happens in the block         | Result                                                                   |
| --------------------------------- | ------------------------------------------------------------------------ |
| It ends normally                  | The page is saved. You get the diff, warnings, and a command to undo it. |
| It raises an exception            | Nothing is saved.                                                        |
| The content stays the same        | Nothing is saved.                                                        |
| Someone else saves the page first | `Conflict`. Run the script again to use the new version.                 |

※ Warnings never stop a save. A change is easy to undo.

※ You also see how long the save took. Set `CONTENTSGARTEN_TIMINGS=1` to see each step. A step like `save: putFile` is a part of `save`.

## ◆ Read and search

```python
page = wiki.read("Events")
page.content     # as it is stored, with front matter and Liquid tags
page.rendered    # the Markdown after Liquid ran: templates and query results

for hit in wiki.search(prefix="Events/", match={"event.location": True}):
    print(hit.ref, hit.front_matter)
```

- `page.rendered` shows the saved page. Query results in it can be a minute old.
- `search` looks at page names and front matter, not at the text.

## ◆ Pair

The first edit needs approval from someone in the `creators` team.

1. The script stops, and prints a link and a code. `python3 contentsgarten.py pair --co-author "Claude <noreply@anthropic.com>"` does the same, and says who the agent is.
2. The person opens the link, checks the code and the co-author, and approves.
3. Run the script again.

The approval lasts 14 days. People can cancel it at [/dashboard/agents](https://creatorsgarten.org/dashboard/agents).

## ◆ Undo

```bash
python3 contentsgarten.py undo        # lists your recent edits
python3 contentsgarten.py undo 1a2b3c4d
```

- It works on the machine that made the edit. Elsewhere, use the page's history on GitHub.
- It stops if the page has changed since.
- It empties a page that the edit created. Only someone on GitHub can delete the page.

## ◆ How it works

- **`public/contentsgarten.py`** makes a random key and keeps it in `~/.config/contentsgarten`.
- **`src/packlets/backend/wikiAgents/`** stores only the hash of the key, with who approved it. On each save, it checks the key and [who can edit](./wiki-guide.md#how-the-site-checks-who-can-edit), and signs a short-lived token for the wiki. The agent never gets that token.
- **The wiki server** keeps no state about agents. It treats the token as it does for a save in the browser.
- **The commit** has the summary in its title, and credits the person and the agent:

  ```
  Update page Events/bkkjs25: Add the venue

  Co-authored-by: User <193136+username@users.noreply.github.com>
  Co-authored-by: Claude <noreply@anthropic.com>
  ```

- **A co-author** cannot have a GitHub address, because the wiki counts those as people who contributed.

To try it on made-up data, run `pnpm dev:stubs` and set `CONTENTSGARTEN_URL=http://localhost:5173`. The tests are in `tests/http/wiki-agents.spec.ts`.
