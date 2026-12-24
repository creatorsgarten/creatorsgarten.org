"""Edit the Creatorsgarten wiki from Python. One file, no dependencies.

    from contentsgarten import wiki

    with wiki.page("Events/bkkjs25", summary="Add the venue") as page:
        page.content = page.content.replace("TBA", "One Bangkok")

When the block ends, the page is saved on the wiki, live and public. You get
the diff, warnings about likely mistakes, and a command to undo the change.

  - An exception inside the block: nothing is saved.
  - Nothing changed: nothing is saved.
  - Someone else saved the page first: `Conflict`. Run your script again.

Reading needs no approval:

    page = wiki.read("Events")
    page.content      # the page as it is stored, with front matter and Liquid
    page.rendered     # the Markdown after Liquid ran: templates, query results
    page.exists

    for hit in wiki.search(prefix="Events/", match={"event.location": True}):
        hit.ref, hit.front_matter    # names of pages, up to 1000

`match` compares front matter. A value is a string, a list of strings, or True
for "has this property". `search` does not look at the text of pages.

Before the first edit, a person has to let you in. Your script stops and prints
a link. Show the link and the code to the person you work for. After they
approve, run your script again. The approval lasts 14 days.

    python3 contentsgarten.py pair --co-author "Claude <noreply@anthropic.com>"
                                          print the link
    python3 contentsgarten.py pair --wait wait for the approval
    python3 contentsgarten.py undo        list your recent edits
    python3 contentsgarten.py undo <id>   undo one of them

The co-author is you. Each edit credits you next to the person, in the same way
as `Co-authored-by` in a Git commit.

Set CONTENTSGARTEN_TIMINGS=1 to see how long each step of a save took.

Please write summaries for people: say what changed and why. How the wiki works:
https://github.com/creatorsgarten/creatorsgarten.org/blob/main/docs/wiki-guide.md
"""

import argparse
import contextlib
import difflib
import hashlib
import json
import os
import secrets
import shlex
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

__all__ = ["wiki", "Wiki", "Page", "WikiError", "Conflict", "NotPaired"]

DEFAULT_URL = "https://creatorsgarten.org"
MAX_DIFF_LINES = 200


class WikiError(Exception):
    """The wiki did not do what you asked."""


class Conflict(WikiError):
    """The page changed after you read it. Nothing was saved."""


class NotPaired(SystemExit):
    """A person has to approve first. Ends the script and prints the link."""


class Page:
    def __init__(self, data):
        self.ref = data["pageRef"]
        self.exists = data["exists"]
        self.revision = data["revision"]
        self.rendered = data["rendered"]
        self._stored = data["content"]
        # Most pages were written in a browser, which uses CRLF. Scripts expect
        # LF, so convert it here, and back when saving.
        self._crlf = "\r\n" in self._stored
        self.content = _lf(self._stored)

    def __repr__(self):
        return f"<Page {self.ref}{'' if self.exists else ' (does not exist)'}>"


class SearchHit:
    def __init__(self, data):
        self.ref = data["pageRef"]
        self.front_matter = data["frontMatter"]
        self.last_modified = data["lastModified"]

    def __repr__(self):
        return f"<SearchHit {self.ref}>"


class Wiki:
    def __init__(self, url=None, home=None):
        self.url = (url or os.environ.get("CONTENTSGARTEN_URL") or DEFAULT_URL).rstrip(
            "/"
        )
        self.home = (
            home
            or os.environ.get("CONTENTSGARTEN_HOME")
            or os.path.join(os.path.expanduser("~"), ".config", "contentsgarten")
        )
        parts = urllib.parse.urlsplit(self.url)
        if parts.scheme != "https" and parts.hostname not in ("localhost", "127.0.0.1"):
            raise ValueError("CONTENTSGARTEN_URL must start with https://")

    # --- Read ----------------------------------------------------------------

    def read(self, ref):
        """Returns a page as it is now, also if it does not exist yet."""
        query = urllib.parse.urlencode({"pageRef": ref})
        return Page(self._call("GET", f"getPage?{query}"))

    def search(self, prefix=None, match=None):
        """Finds pages by the start of their name and by their front matter."""
        body = {}
        if prefix:
            body["prefix"] = prefix.rstrip("/") + "/"
        if match:
            body["match"] = match
        return [SearchHit(hit) for hit in self._call("POST", "searchPages", body)]

    # --- Edit ----------------------------------------------------------------

    @contextlib.contextmanager
    def page(self, ref, summary):
        """Opens a page to change its `content`, and saves it afterwards."""
        summary = " ".join(summary.split())
        if not 1 <= len(summary) <= 200:
            raise ValueError("The summary must have 1 to 200 characters")
        self._require_key()
        page = self.read(ref)
        before = page.content
        yield page
        if not isinstance(page.content, str):
            raise TypeError("page.content must be a string")
        content = _lf(page.content)
        if content == before:
            _say(f"{ref}: no change, so nothing is saved")
            return
        stored = content.replace("\n", "\r\n") if page._crlf else content
        self._save(page, stored, summary)

    def undo(self, edit_id):
        """Puts back the text from before an edit made on this machine."""
        try:
            with open(self._edit_path(edit_id), encoding="utf-8") as file:
                edit = json.load(file)
        except FileNotFoundError:
            raise WikiError(
                f"No edit {edit_id} on this machine. Run `undo` without an id to "
                "list them."
            ) from None
        self._require_key()
        page = self.read(edit["ref"])
        if page.revision != edit["revision"]:
            raise Conflict(
                f"{edit['ref']} has changed since that edit, so undoing it could "
                f"remove other changes. Edit the page instead. History: "
                f"{_history_url(edit['ref'])}"
            )
        self._save(page, edit["before"] or "", f"Undo: {edit['summary']}"[:200])
        if edit["before"] is None:
            _say(
                "Note: that edit created the page. The page is empty now, but only "
                f"someone on GitHub can delete it: {_history_url(edit['ref'])}"
            )

    def edits(self):
        """Lists the edits made on this machine, newest first."""
        folder = os.path.join(self.home, "edits")
        edits = []
        for name in os.listdir(folder) if os.path.isdir(folder) else []:
            with open(os.path.join(folder, name), encoding="utf-8") as file:
                edit = json.load(file)
            if edit["url"] == self.url:
                edits.append(edit)
        return sorted(edits, key=lambda edit: edit["time"], reverse=True)

    def _save(self, page, stored, summary):
        body = {"pageRef": page.ref, "content": stored, "summary": summary}
        if page.revision is not None:
            body["oldRevision"] = page.revision
        started = time.monotonic()
        result = self._call("POST", "savePage", body, with_key=True)
        took = time.monotonic() - started

        # Keep what undo needs before anything else can go wrong.
        edit_id = secrets.token_hex(4)
        self._write(
            self._edit_path(edit_id),
            {
                "id": edit_id,
                "url": self.url,
                "ref": page.ref,
                "summary": summary,
                "time": time.time(),
                "revision": result["revision"],
                "before": page._stored if page.exists else None,
            },
        )
        _say(f"\n■ {'Saved' if page.exists else 'Created'} {page.ref}: {summary}")
        _say(f"  {self.url}/wiki/{page.ref}")
        _say(f"  Took {took:.1f} s")
        if os.environ.get("CONTENTSGARTEN_TIMINGS"):
            for step in result.get("timings", []):
                _say(f"  {step['ms']:8.0f} ms  {step['name']}")
        _say(_diff(_lf(page._stored), _lf(stored)))
        for warning in result["warnings"]:
            _say(f"※ {warning}")
        script = shlex.quote(os.path.abspath(__file__))
        _say(f"→ To undo: python3 {script} undo {edit_id}")

    # --- Pair ----------------------------------------------------------------

    def pair(self, co_author=None, wait=False):
        """Asks for access. Returns whether a person has approved it."""
        co_author = co_author or _guess_co_author()
        entry = self._load_keys().get(self.url)
        status = self._status(entry)
        if status == "pending" and (
            _expired(entry) or co_author not in (None, entry.get("co_author"))
        ):
            status = "unknown"
        if status == "unknown":
            if not co_author:
                raise NotPaired(
                    "Say who you are first, so that your edits can credit you:\n"
                    '  python3 contentsgarten.py pair --co-author "Name <email>"'
                )
            entry = self._request_access(co_author)
            status = "pending"
        if status == "approved":
            return True

        _say(
            f"\n{entry['co_author']} needs your approval to edit the wiki.\n\n"
            f"  1. Open {entry['link']}\n"
            f"  2. Check that the page shows the code {entry['code']}\n"
            "  3. Approve it within 15 minutes\n"
        )
        while wait and not _expired(entry):
            time.sleep(3)
            if self._status(entry) == "approved":
                _say("Approved.")
                return True
        return False

    def _require_key(self):
        # A person at a terminal can see the link while we wait. An agent often
        # sees the output only after the command ends, so stop instead.
        if self.pair(wait=sys.stdout.isatty()):
            return
        raise NotPaired(
            "Not approved yet, so nothing was changed. Show the link and the code "
            "above to the person you work for. After they approve, run this again."
        )

    def _request_access(self, co_author):
        key = "cgw_" + secrets.token_urlsafe(32)
        key_hash = hashlib.sha256(key.encode()).hexdigest()
        request = self._call(
            "POST", "requestAccess", {"keyHash": key_hash, "coAuthor": co_author}
        )
        entry = {
            "key": key,
            "co_author": co_author,
            "code": request["code"],
            "link": self.url + request["path"],
            "requested": time.time(),
        }
        self._write(self._keys_path(), {**self._load_keys(), self.url: entry})
        return entry

    def _status(self, entry):
        if not entry:
            return "unknown"
        return self._call("GET", "getKeyStatus", key=entry["key"])["status"]

    # --- Storage -------------------------------------------------------------

    def _keys_path(self):
        return os.path.join(self.home, "keys.json")

    def _edit_path(self, edit_id):
        return os.path.join(self.home, "edits", f"{os.path.basename(edit_id)}.json")

    def _load_keys(self):
        try:
            with open(self._keys_path(), encoding="utf-8") as file:
                return json.load(file)
        except FileNotFoundError:
            return {}

    def _write(self, path, data):
        """Writes a file that only this user can read."""
        os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
        temporary = f"{path}.{os.getpid()}.tmp"
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        with os.fdopen(os.open(temporary, flags, 0o600), "w", encoding="utf-8") as file:
            json.dump(data, file)
        os.replace(temporary, path)

    # --- Network -------------------------------------------------------------

    def _call(self, method, path, body=None, key=None, with_key=False):
        headers = {"User-Agent": "contentsgarten.py", "Accept": "application/json"}
        if with_key:
            key = self._load_keys()[self.url]["key"]
        if key:
            headers["Authorization"] = f"Bearer {key}"
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        request = urllib.request.Request(
            f"{self.url}/api/backend/wikiAgents/{path}", body, headers, method=method
        )
        try:
            with _opener.open(request, timeout=60) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            message = _error_message(error)
            raise (Conflict if error.code == 409 else WikiError)(message) from None
        except OSError as error:  # includes URLError and timeouts
            uncertain = " The change may be saved, so check the page first."
            raise WikiError(
                f"Unable to reach {self.url}: {error}."
                f"{uncertain if path == 'savePage' else ''}"
            ) from None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Keeps the key from being sent to another address."""

    def redirect_request(self, *args):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _error_message(error):
    text = error.read().decode("utf-8", "replace")
    try:
        data = json.loads(text)
        message = data.get("error") or data.get("message") or text
    except (ValueError, AttributeError):
        message = text[:500]
    if error.code == 409:
        return f"{message}. Nothing was saved. Run your script again to use the new version."
    return f"{message} (HTTP {error.code})"


def _expired(entry):
    return time.time() > entry["requested"] + 14 * 60


def _guess_co_author():
    if os.environ.get("CONTENTSGARTEN_CO_AUTHOR"):
        return os.environ["CONTENTSGARTEN_CO_AUTHOR"]
    return "Claude <noreply@anthropic.com>" if os.environ.get("CLAUDECODE") else None


def _history_url(ref):
    return f"https://github.com/creatorsgarten/wiki/commits/main/wiki/{ref}.md"


def _lf(text):
    return text.replace("\r\n", "\n")


def _diff(before, after):
    lines = list(
        difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="")
    )[2:]
    hidden = len(lines) - MAX_DIFF_LINES
    if hidden > 0:
        lines = lines[:MAX_DIFF_LINES] + [f"(and {hidden} more lines)"]
    return "\n".join(lines) or "(only line endings changed)"


def _say(text):
    try:
        print(text, flush=True)
    except UnicodeEncodeError:
        print(text.encode("ascii", "backslashreplace").decode(), flush=True)


wiki = Wiki()


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command")
    pair = commands.add_parser("pair", help="ask a person for access")
    pair.add_argument("--co-author", help='who you are, as "Name <email>"')
    pair.add_argument("--wait", action="store_true", help="wait for the approval")
    undo = commands.add_parser("undo", help="undo an edit from this machine")
    undo.add_argument("id", nargs="?")
    args = parser.parse_args()

    try:
        if args.command == "pair":
            if wiki.pair(co_author=args.co_author, wait=args.wait):
                _say("Paired. You can edit the wiki.")
            elif args.wait:
                sys.exit("Nobody approved it in time.")
        elif args.command == "undo" and args.id:
            wiki.undo(args.id)
        elif args.command == "undo":
            for edit in wiki.edits()[:20]:
                when = time.strftime("%Y-%m-%d %H:%M", time.localtime(edit["time"]))
                _say(f"{edit['id']}  {when}  {edit['ref']}: {edit['summary']}")
        else:
            parser.print_help()
    except WikiError as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
