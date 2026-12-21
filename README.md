# Turbo C++ in the browser

## How it fits together
- **Your page** (HTML/CSS/JS) shows the buttons and stores files.
- **js-dos 8.5.4** is DOSBox (a DOS PC emulator) compiled to WebAssembly, a fast format browsers can run.
- **Turbo C++** is your own DOS program. It runs inside that pretend PC and compiles exactly as it did on DOS.
- **The bundle** (`tc.jsdos`) is a ZIP holding your Turbo C++ folder plus `dosbox.conf`, the PC's startup settings.

`app.js` uses the `Dos()` function and its `editor` API (`open`, `start`, `tree`, `readFile`, `files`, `restart`), added in js-dos 8.5.4.

## Folders
    turbo-web/
      index.html  style.css  app.js
      .nojekyll  .gitignore  README.md
      tools/vendor.js  tools/build_bundle.py
      vendor/     created in step 1 (commit it)
      TC/         YOUR compiler files (never commit)
      tc.jsdos    created in step 2 (never commit)

## What you must supply
A licensed DOS copy of Turbo C++ (these steps assume 3.0, installed as `C:\TC`). Borland's software is not included, and owning a copy does not by itself let you publish it. Put the installed contents in `turbo-web/TC/`, so that `TC/BIN/TC.EXE`, `TC/INCLUDE/`, `TC/LIB/` and `TC/BGI/` exist (include the `.BGI` and `.CHR` files). An installer or setup disks must be installed first (DOSBox on your PC works).

## Steps (needs Node 18+ and Python 3)
1. Get the libraries:

       npm install --no-save js-dos@8.5.4 fflate@0.8.2
       node tools/vendor.js

2. Build the bundle: `python tools/build_bundle.py TC`
3. Run locally: `python -m http.server 8000`, then open http://localhost:8000 (opening index.html by double-click will not work).
4. Click **Load compiler**, pick `tc.jsdos`, then **Start**.
5. In Turbo C++, check **Options > Directories**: Include `C:\TC\INCLUDE`, Library `C:\TC\LIB`, Output `C:\WORK`. For graphics, tick **Options > Linker > Libraries > Graphics library**.

## Deploy to GitHub Pages
Create an empty repository, then:

    git init
    git add .
    git status     # confirm TC/ and tc.jsdos are NOT listed
    git commit -m "Turbo C++ web"
    git branch -M main
    git remote add origin https://github.com/YOUR-NAME/YOUR-REPO.git
    git push -u origin main

On GitHub: **Settings > Pages > Deploy from a branch > main / (root)**. The public site has no Borland files; you pick your `tc.jsdos` once per browser. js-dos is GPL-licensed, so keep its notices and credit it.

## Saving and how to check it
Every 3 seconds the page copies the files in `C:\WORK` to IndexedDB (a database inside your browser).

To verify: create `HELLO.C`, press **F2**, wait for "Saved 1 file(s)" or more, refresh, press **Start**, then **F3** and open it.

Not kept: text you have not saved with F2, `.EXE`/`.OBJ` files, subfolders, and anything outside `C:\WORK`. Clearing site data or using a private window loses files, so **Export** backups. localhost and github.io have separate storage. Use one tab at a time.

## Keys and limits
- F2 save, F3 open, F9 build, Ctrl+F9 run, Alt+F5 output screen. On laptops you may need Fn. If the system grabs a shortcut, use the menus (Alt+R for Run).
- Turbo C++ is pre-standard: use `<iostream.h>`, no `std::`, no modern C++. File names are 8.3 (`LAB1.C`).
- Phones are awkward without a physical keyboard. Sound, mouse and timing (`delay`) may differ from real hardware; change `cycles` in the build script if needed.
- If you leave Turbo C++, type `tc` at the DOS prompt or press Restart.

## Test programs (type them in; they are not part of the site)
HELLO.CPP (console, C and C++)

    #include <iostream.h>
    #include <stdio.h>
    int main() { printf("C OK\n"); cout << "C++ OK" << endl; return 0; }

KEYS.C (keyboard)

    #include <stdio.h>
    #include <conio.h>
    int main(void) {
        int n, c;
        printf("Number: "); scanf("%d", &n);
        while (getchar() != '\n');
        printf("Letter then Enter: "); c = getchar();
        printf("Got %d and %c. Press a key: ", n, c);
        printf("code %d", getch());
        getch(); return 0;
    }

SCREEN.C (conio.h)

    #include <conio.h>
    int main(void) {
        clrscr(); textbackground(BLUE); textcolor(YELLOW);
        gotoxy(10, 5); cprintf("conio OK"); getch(); return 0;
    }

FILES.C (file handling)

    #include <stdio.h>
    int main(void) {
        char s[40] = "";
        FILE *f = fopen("DATA.TXT", "w");
        if (!f) return 1;
        fputs("file OK", f); fclose(f);
        f = fopen("DATA.TXT", "r");
        fgets(s, sizeof s, f); fclose(f);
        puts(s); return 0;
    }

GFX.C (graphics.h)

    #include <graphics.h>
    #include <conio.h>
    #include <stdio.h>
    int main(void) {
        int gd = DETECT, gm;
        initgraph(&gd, &gm, "C:\\TC\\BGI");
        if (graphresult() != grOk) { puts("BGI failed"); getch(); return 1; }
        circle(320, 240, 100); outtextxy(270, 236, "graphics OK");
        getch(); closegraph(); return 0;
    }

## Changing it
Buttons live in `index.html`, colours in `style.css`, skipped file types in `SKIP`, autosave timing in `setInterval`, and DOS settings in `CONF`.

## Test status
Written against the js-dos documentation. **Not yet run with Turbo C++ or in a browser.** Treat every feature as unverified until the tests above pass.
