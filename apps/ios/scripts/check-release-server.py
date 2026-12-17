import json
import re
import sys

DEVELOPMENT_WORKER = re.compile(r"https://minori-v2-dev\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev")


def fail(message):
    print(f"error: {message}", file=sys.stderr)
    sys.exit(1)


def load_config(config_path):
    try:
        with open(config_path, encoding="utf-8") as handle:
            config = json.load(handle)
    except FileNotFoundError:
        fail(f"{config_path} is missing. Run pnpm ios:sync before a Release build.")
    except json.JSONDecodeError:
        fail(f"{config_path} is not valid JSON. Run pnpm ios:sync before a Release build.")
    if not isinstance(config, dict):
        fail(f"{config_path} is not a JSON object. Run pnpm ios:sync before a Release build.")
    return config


def main(configuration, config_path):
    if configuration != "Release":
        return
    server = load_config(config_path).get("server")
    if server is None:
        return
    url = server.get("url") if isinstance(server, dict) else None
    if isinstance(url, str) and server == {"url": url} and DEVELOPMENT_WORKER.fullmatch(url):
        print("note: Release build loads the development worker. Upload it as TestFlight Internal Only.", file=sys.stderr)
        return
    fail(
        "capacitor.config.json names a server other than the development worker. "
        "Run pnpm ios:sync or pnpm ios:sync:testflight before a Release build."
    )


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
