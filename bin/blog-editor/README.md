# Blog editor

A small writing app for the blog on this site. It runs only on your Mac, in your browser.
It is not part of the website, and nothing you write goes live until you publish the post
and push it to GitHub.

## Start and stop

- **Start:** double-click `start.command` in this folder (`bin/blog-editor/`).
  A Terminal window opens, and the editor opens in your browser at http://localhost:4001/editor/.
- **Or from Terminal**, in the repo folder:
  ```bash
  python3 bin/blog-editor/server.py --open
  ```
- **Stop:** close the Terminal window, or press **Ctrl + C** in it.

The preview needs the site's local server (Jekyll) on port 4000:

- If nothing runs on port 4000, the editor starts Jekyll itself with `--drafts` and stops it
  when the editor stops. The first start takes about 30 seconds. Its log is `jekyll.log` in this folder.
- If you already started Jekyll yourself, the editor uses it. That server must have `--drafts`,
  or drafts show "page not found" in the preview:
  ```bash
  PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" bundle exec jekyll serve --lsi --livereload --drafts
  ```

## The screen

| Part | What it does |
|---|---|
| Left | All posts, in 2 groups: **Drafts** and **Published**. Click a post to open it. **+ New post** asks for a title and creates a draft. |
| Middle, top | **Title**, **Description** (1 sentence for the blog list and link previews), **Tags** (separated by spaces) and **Date**. |
| Middle, bottom | The Markdown editor, with buttons for bold, italic, headings, quotes, lists, links, code and tables. The word count is at the bottom. |
| Right | The preview, in your real site style. **Open in new tab** shows it in a full browser tab. |

The address in the browser includes the open post, for example
`http://localhost:4001/editor/#drafts/my-post.md`. You can bookmark it.

## Write

1. Click **+ New post** and type a title. The editor creates `_drafts/<short-name>.md`.
   The short name comes from the title, for example "ICLR 2027 recap" becomes `iclr-2027-recap`.
2. Fill in the description and tags.
3. Write in the editor. Markdown works as usual: `**bold**`, `*italic*`, `## Heading`,
   `[link text](https://example.com)`, and code blocks between lines of three backticks.
   Math goes between `$$ … $$`.
4. The editor saves on its own about 1 second after you stop typing. **Cmd + S** saves at once.
   The status next to the buttons shows "Saved" and the time.
5. The preview updates about 2 seconds after each save and keeps your scroll position.

`_drafts/0000-00-00-template.md` shows more features: tables of contents, figures, math and
paper citations. The editor does not list it, but you can copy from it.

## Add images

- Drag a photo into the text, paste it with **Cmd + V**, or click **Add image**.
- JPG, PNG, HEIC, WebP and GIF files work. iPhone HEIC photos become JPG.
- The editor saves the image to `assets/img/blog/<short-name>/`. It shrinks the image to at most
  2000 px on the long side, turns it the right way up, and removes its metadata, including the
  GPS location. It never overwrites an image that already exists; it adds `-2`, `-3` to the name.
- It inserts a line like this where your cursor is:
  ```
  {% include figure.html path="assets/img/blog/my-post/photo.jpg" class="img-fluid rounded z-depth-1" zoomable=true caption="" %}
  ```
  Write the caption between the quotes after `caption=`. On the site, visitors can click the image to enlarge it.

## Publish

1. Check the **Date** field. Publishing puts this date in the file name and in the post's address,
   `/blog/<year>/<short-name>/`.
2. Click **Publish**. The editor moves the file to `_posts/YYYY-MM-DD-<short-name>.md`.
3. The post is still only on your Mac. To put it on the live site, commit and push:
   ```bash
   git add _posts assets/img/blog
   git commit -m "add blog post: <title>"
   git push origin master
   ```
   The site updates about 6 minutes after the push.

**Move back to drafts** undoes a publish: it moves the post back to `_drafts/`. After the next
push, the post is no longer on the site.

**Before your first post goes live:** set `blog_nav_title: Blog` in `_config.yml`, so that
"Blog" appears in the top menu between Publications and More. Without it, the blog is only
reachable at `/blog/`.

## Files

```
_drafts/<short-name>.md              drafts; never published
_posts/YYYY-MM-DD-<short-name>.md    published posts
assets/img/blog/<short-name>/        the images of each post
bin/blog-editor/                     this editor (not part of the site)
  server.py                          the local server (Python standard library only)
  index.html                         the editor page
  start.command                      double-click to start
```

To delete a draft, delete its file in Finder (and its image folder, if it has one).

## When something does not work

| Problem | What to do |
|---|---|
| The preview says "page not found" | The Jekyll server runs without `--drafts`. Stop it and start it with `--drafts` (see "Start and stop"), or stop it and let the editor start its own. |
| The preview says "The Jekyll server is not running yet" | Wait about 30 seconds after the start. If it stays, read `jekyll.log` in this folder. |
| The editor shows a plain text box without buttons | The editor buttons load from the internet (jsDelivr). Check your internet connection. Writing and saving still work. |
| "Address already in use" when starting | The editor is already running in another Terminal window. Use that one, or close it first. |
| A change in the form does not show in the preview | Wait 2 seconds. A new date moves the post to a new address; the preview follows it after the save. |

## Safety

- The editor listens only on your own Mac (127.0.0.1). Other computers cannot reach it.
- It only writes to `_drafts/`, `_posts/` and `assets/img/blog/`, and it refuses other file paths.
- It refuses requests from other websites open in your browser.
