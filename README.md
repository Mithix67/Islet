# Island

Island is a Dynamic Island-style floating desktop companion for Windows. It shows weather, battery, Bluetooth, network, media, audio devices, and quick system toggles in a compact pill that expands into a panel.

## Install

Download the latest installer from GitHub Releases and run it. The app is unsigned, so Windows SmartScreen may warn you. Click "More info", then "Run anyway".

## Updates

The app checks GitHub Releases about 20 seconds after startup and every 6 hours. It downloads updates in the background and installs them when you quit or when you click "Restart to update". The automatic check can be turned off in Settings. Manual checks always work.

## Privacy

Every outbound request:
- Open-Meteo weather: sends latitude and longitude, only when a city is set.
- GitHub Releases: checks for new versions. GitHub sees your IP address and the request.
- Media titles, artists, and Bluetooth device names stay on this PC.

## Windows SmartScreen

The installer is unsigned. Click "More info", then "Run anyway".

## Known issues

- Start with Windows only works in the installed app.
- The exe shows Electron metadata.
- Media and Bluetooth need Windows 10 or 11.

## Maintainer release process

1. Bump "version" in package.json.
2. Set a token for this PowerShell session: $env:GH_TOKEN = "your-token"
3. Run: npm run build -- --publish always
4. This uploads the installer, its .blockmap, and latest.yml to a draft release on GitHub.
5. Open the draft on GitHub, check it, and click Publish.

Note: the installed app only sees published releases, not drafts.
