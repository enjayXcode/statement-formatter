# Statement Formatter

Desktop app (Tauri 2 + vanilla JS) that converts the raw system-generated statements
into the fixed-width layout the processor needs: **TAX ONLINE**, **TAX CUSTOMS**, **TAX APF**.

## Using it
1. Open files (Ctrl+O), drag them onto the window, or paste a raw statement.
2. The type is detected from the header (`RFA APF`, `RFA CUSTOMS`, `TAX ONLINE`). Click a type button to force one.
3. Check the preview and the balance checks, then **Copy**, **Save .txt** (Ctrl+S) or **Save all** (Ctrl+Shift+S).

Output files are named `DD-MM-YYYY-<account>.txt`, use CRLF line endings and no BOM.
Warnings appear if a balance does not reconcile, a date differs from the header, or a line is not recognised.

## Getting the .exe

### Option A: GitHub Actions (no tools needed on your PC)
Push this folder to a GitHub repo, open **Actions > Build Windows app > Run workflow**.
Download the `StatementFormatter-windows` artifact: the portable `statement-formatter.exe` and a setup installer.

### Option B: build on a Windows PC
Install Node 20+, Rust (rustup) and the Visual Studio C++ Build Tools (WebView2 ships with Windows 10/11), then:

    npm install
    npm test
    npm run tauri build

Results: `src-tauri/target/release/statement-formatter.exe` and `src-tauri/target/release/bundle/nsis/`.

## Changing a template
All layout and wording lives in `src/formatter.js` (`TYPES` for narration text, `COL` for column positions).
`npm test` re-renders the three sample files byte for byte and formats the three raw files, so a change that breaks the layout is caught.
