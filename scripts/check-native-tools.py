"""Inspect plugin metadata and effective tools without printing session identifiers."""
import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path.home() / ".openclaw"
PLUGIN = Path(__file__).resolve().parents[1] / "menu" / "plugin"


def read(path):
    return json.loads(path.read_text())


def cli(*args):
    # Use a file so the CLI flushes the entire JSON even with a large tool catalog.
    with tempfile.TemporaryFile() as out:
        subprocess.run(["openclaw", *args, "--json"], check=True, stdout=out,
                       stderr=subprocess.PIPE, timeout=90)
        out.seek(0)
        return json.load(out)


def inspect_session(agent, account, expected):
    owner = read(ROOT / "openclaw-weixin" / "accounts" / (account + ".json"))["userId"]
    key = ":".join(["agent", agent, "openclaw-weixin", account, "direct", owner]).lower()
    params = json.dumps(dict(agentId=agent, sessionKey=key))
    inventory = cli("gateway", "call", "tools.effective", "--params", params, "--timeout", "45000")
    if inventory["agentId"] != agent:
        raise ValueError("Unexpected agent")
    actual = {item["id"] for group in inventory["groups"] for item in group["tools"]}
    missing = expected - actual
    extra = actual - expected - {"session_status"} if agent == "family-01" else set()
    print(agent, "native", len(expected - missing), "/", len(expected),
          "missing", sorted(missing), "unexpected tools", len(extra), flush=True)
    return not missing and not extra


def check():
    manifest = read(PLUGIN / "openclaw.plugin.json")
    expected = set(manifest["contracts"]["tools"])
    if len(expected) != 5 or not manifest["contracts"].get("agentToolResultMiddleware"):
        raise ValueError("Unexpected plugin contract")
    state = cli("plugins", "inspect", "family-menu", "--runtime")
    install = state["install"]
    metadata = (install["version"] == manifest["version"] == state["plugin"]["version"]
                and expected == set(install["acceptedSurface"]["tools"])
                and expected == set(state["plugin"]["toolNames"]))
    print("registration", "ok" if metadata else "mismatch", flush=True)
    accounts = {x["agent"]: x["account"] for x in read(ROOT / "family/members.json")
                if x["state"] == "active"}
    results = []
    for agent in ("main", "family-01"):
        if agent not in accounts:
            print(agent, "not active")
            return False
        results.append(inspect_session(agent, accounts[agent], expected))
    return metadata and all(results)


if __name__ == "__main__":
    try:
        raise SystemExit(0 if check() else 1)
    except (OSError, ValueError, TypeError, KeyError, AssertionError, subprocess.SubprocessError) as exc:
        print("Verification unavailable:", type(exc).__name__)
        raise SystemExit(2) from None
