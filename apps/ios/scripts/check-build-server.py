import json
import os
import re
import sys

DEVELOPMENT_WORKER = re.compile(r"https://minori-v2-dev\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev")
RELEASE_API_ORIGIN = re.compile(r"https://[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?/?")


SYNC_HINT = {
    "Release": "Run pnpm ios:sync before a Release build.",
    "TestFlightInternal": "Run pnpm ios:sync:testflight before a TestFlightInternal build.",
}


def fail(configuration, reason):
    print(f"error: {reason} {SYNC_HINT[configuration]}", file=sys.stderr)
    sys.exit(1)


def load_server(configuration, config_path):
    try:
        with open(config_path, encoding="utf-8") as handle:
            config = json.load(handle)
    except FileNotFoundError:
        fail(configuration, f"{config_path} is missing.")
    except json.JSONDecodeError:
        fail(configuration, f"{config_path} is not valid JSON.")
    if not isinstance(config, dict):
        fail(configuration, f"{config_path} is not a JSON object.")
    return config.get("server")


def is_development_worker(server):
    url = server.get("url") if isinstance(server, dict) else None
    return isinstance(url, str) and server == {"url": url} and DEVELOPMENT_WORKER.fullmatch(url) is not None


def main(configuration, config_path):
    if configuration not in SYNC_HINT:
        return
    server = load_server(configuration, config_path)
    if configuration == "Release" and server is not None:
        fail(configuration, "capacitor.config.json contains server.")
    if configuration == "Release" and RELEASE_API_ORIGIN.fullmatch(os.environ.get("MINORI_API_ORIGIN", "")) is None:
        print(
            "error: MINORI_API_ORIGIN must be the https://<host> origin of the API the Native HTTP Bridge calls. "
            "Pass it as a build setting, e.g. xcodebuild ... MINORI_API_ORIGIN=https://api.example.com",
            file=sys.stderr,
        )
        sys.exit(1)
    if configuration == "TestFlightInternal" and not is_development_worker(server):
        fail(configuration, "capacitor.config.json must load only the development worker.")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
