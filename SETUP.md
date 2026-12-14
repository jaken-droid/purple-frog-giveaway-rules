# Giveaway counter: setup in plain words

**What this does.** Every 15 minutes a free robot on GitHub asks Facebook for the comments on your giveaway post, counts how many *different people* commented, and updates the "X of 100 entered" counter on your giveaway page. When the 100th different person has commented, it closes the contest and picks a winner at random. You never copy and paste comments again.

**Nothing is live yet.** This folder is a draft. Nothing gets put on your public page until you say yes.

**Cost: $0.** GitHub Actions and GitHub Pages are free for a public repository, and reading your own Page's comments from Facebook is free.

**Keep these private:** your Facebook app secret and your Page token. Never type them into a chat, email or text, and never put them in a file in the repository. They go in only two places: your own browser (steps 3 and 4) and the GitHub "secret" box (step 6).

---

## Before you start (what you need)
- You are logged in to Facebook as the **admin of the Purple Frog Roofing Page** (full control).
- You can sign in to the GitHub account that owns the `purple-frog-giveaway-rules` repository.
- The giveaway post is already published on the Page.

## Step 1. Sign up as a Meta developer (free)
Go to https://developers.facebook.com while logged in as yourself (the Page admin) and register as a developer if it asks. Meta's guide says you must register as a developer and be logged in before you can create an app: https://developers.facebook.com/docs/development/create-an-app/

## Step 2. Create the app (Business type)
1. Go to https://developers.facebook.com/apps/creation/ and enter an app name (for example "Purple Frog Giveaway Counter") and your email.
2. Meta's current guide describes picking a **use case** instead of an app "type". The one the guide uses as its Page example is **"Manage everything on your Page"**; it adds the permissions `pages_show_list` and `business_management` for you. If the screen instead asks for an app type, pick **Business**. (I read the guide but could not see your screen, so the button names may be slightly different. Pick whatever is closest to "manage my Page" / "Business".)
3. When it asks about a business portfolio, you can choose "I don't want to connect a business portfolio yet". Meta says a portfolio is required only for data you do not own or manage. If Meta insists on one later, pick the business portfolio that owns your Page.
4. Keep the app in **Development mode**. Do not switch it to Live and do not submit it for review.

Source: https://developers.facebook.com/docs/development/create-an-app/

## Step 3. Get a Page access token
Use Meta's Graph API Explorer: https://developers.facebook.com/tools/explorer/ (guide: https://developers.facebook.com/docs/graph-api/guides/explorer/ )
1. Pick your new app in the app drop-down at the top right.
2. In the "User or Page" drop-down, get a **User access token**.
3. In the Permissions drop-down add these three, then click Generate / Get Token and say yes to everything (choose your Purple Frog Page when it asks which Pages):
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_read_user_content`
4. That gives a **short-lived** token (about 1 to 2 hours). Do not use it yet. Go to step 4.

Meta lists what each permission does here: https://developers.facebook.com/docs/permissions/reference/pages_read_user_content (`pages_read_user_content` is the one that lets an app read comments on the Page.)

## Step 4. Turn it into a token that does not expire
Meta's rule: a long-lived **Page** token is made from a long-lived **User** token. Page: https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/
1. In your app's dashboard, open the app settings (usually App settings, then Basic) and copy the **App ID** and **App Secret**. (Keep the secret private.)
2. In your **own browser address bar** (not in any chat), open this address after filling in the three blanks:

   `https://graph.facebook.com/v27.0/oauth/access_token?grant_type=fb_exchange_token&client_id=YOUR_APP_ID&client_secret=YOUR_APP_SECRET&fb_exchange_token=THE_SHORT_TOKEN_FROM_STEP_3`

   It shows a long-lived User token (lasts about 60 days). Copy it.
3. Then open: `https://graph.facebook.com/v27.0/me/accounts?access_token=THE_LONG_USER_TOKEN`
   You will see your Pages. Find **Purple Frog Roofing** and copy its `access_token` value, and write down its `id` (the Page ID). That Page token is the one we use.
4. Check it: open https://developers.facebook.com/tools/debug/accesstoken/ , paste the Page token, and look for "Expires: Never" and the three permissions.
5. Close the tabs. Clear your browser history for those pages if it is a shared computer.

## Step 5. Find the post ID (format `pageid_postid`)
1. Back in the Graph API Explorer, switch the token box to your Page token from step 4 and run:
   `GET  PAGE_ID/posts?fields=id,message,created_time`
2. Find the giveaway post by its message. Its `id` is already in the right shape, like `123456789012345_987654321098765`. That is **FB_POST_ID**.
3. **Test the exact call the robot makes** (this is the important check before turning it on):
   `GET  PAGE_ID_POSTID/comments?filter=stream&fields=id,created_time,from{id,name}`
   You should see comments with a `from` (name and id) on each. If `from` is missing on every comment, stop and tell me (see "Limits" below).

## Step 6. Put the token and post ID into GitHub
GitHub's own instructions: https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions and https://docs.github.com/en/actions/learn-github-actions/variables

On github.com open the **jaken-droid/purple-frog-giveaway-rules** repository, then:
1. Click **Settings** (if you can't see it, use the drop-down menu and pick Settings).
2. In the sidebar under "Security", click **Secrets and variables**, then **Actions**.
3. **Secret:** click the **Secrets** tab, then **New repository secret**. Name: `FB_PAGE_TOKEN`. Secret: paste the Page token. Click **Add secret**. (The box hides it from now on, even from you.)
4. **Variable:** click the **Variables** tab, then **New repository variable**. Name: `FB_POST_ID`. Value: the post ID from step 5. Click **Add variable**.

## Step 7. Swap in the Facebook post link
In `index.html`, find the line with `PASTE-YOUR-GIVEAWAY-POST-LINK-HERE` (there is a comment above it that says SWAP THIS LINK) and replace everything inside the quotes of `href="..."` with the web address of the giveaway post. To get the address: open the post on Facebook, tap its date/time, and copy the address from the browser bar. (I can do this swap for you once you send me that link.)

## Step 8. Put the files in the repository and test (I do this after your yes)
Files go in the repository root: `index.html`, `data/count.json`, `scripts/count-comments.mjs`, `.github/workflows/count-comments.yml`.
1. In the repo, click the **Actions** tab, pick **Count giveaway comments**, click **Run workflow**, then **Run workflow** again.
2. Open the run when it finishes. A good run says something like "Read 12 comments/replies in 1 page(s). Unique commenters: 9." and "Wrote data/count.json". A bad run shows a red X and a plain-English reason.
3. Open your giveaway page. The counter should match the number of different people who commented. It can lag a minute or two behind GitHub.

Workflow how-to: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow

---

## What the robot does with comments
- Counts **different people**, not comments. Several comments, or replies, from one person count once. People are matched by Facebook's id for them; if Facebook gives only a name, it matches on the name ignoring capitals, accents and extra spaces.
- Counts **replies** to comments too, because replies are comments on the post.
- **Ignores comments from your own Page.**
- Entrants are the **first 100 different people by the time of their first comment**. Anyone after that is ignored, as the rules say.
- It closes **only when 100 different people have commented**. It never closes on December 20.
- **Draw:** when the 100th person arrives it takes the 100 entrants, sorts their ids, and computes `sha256(sorted ids + "|" + GitHub run number)`; that number (mod 100) picks the winner. The "seed" is written in the run log so the draw can be re-checked. Because it never prints the ids, only someone with the Page's comment data can recompute it.
- The page shows only **first name + last initial** (for example "Jane S."). Then the result is **frozen**: later runs do nothing and never redraw.
- To contact the winner: the run log prints the winning **comment id** and its time. Open the post on Facebook and find that comment. Only the comment id and time are in the log, not the full name.
- It writes **only a number** to the public repo. The full list of commenter names is never saved.
- The repo and its run logs are **public**. The token is stored as a GitHub secret and GitHub hides it in logs. The robot sends it only in a request header, never in a web address.
- It only commits when the count, status or winner changes. So "Updated <time>" on the page means "the last time the count changed", not the last time it checked.

## Does this need Meta App Review? Does the token expire?
- **App Review: normally no, for your own Page.** Meta says every app gets **Standard Access** to all permissions automatically, and Standard Access works for people who have a role on the app (you are the app's admin). **Advanced Access** (needs App Review and Business Verification) is only for people who do **not** have a role on the app. Source: https://developers.facebook.com/docs/graph-api/overview/access-levels . The permission list also says App Review is for "data that you do not own or manage": https://developers.facebook.com/docs/permissions/reference/pages_read_user_content . I could not test this against your real Page, so step 5's test call is the proof.
- **Expiry: a long-lived Page token has no expiration date** (Meta: "Long-lived Page access token do not have an expiration date and only expire or are invalidated under certain conditions"), but it must be created from a long-lived User token as in step 4. Source: https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/ . Meta's page does not list the "certain conditions". In practice, people report that it stops working if you change your Facebook password, lose your admin role on the Page, remove the app, or Meta flags a security checkpoint. This is not in the doc I read, so treat it as likely, not guaranteed.
- If the token stops working, the robot run turns red and says "code 190". Redo steps 3, 4 and 6 (replace the secret). The count on the page simply stops moving until you do.

## Limits and things to know (Meta and GitHub)
1. **Commenter names/ids and Page tokens.** Since Graph API v2.11, Meta returns commenter info for objects on a Page **only with a Page access token** (https://developers.facebook.com/docs/graph-api/changelog/version2.11). That is why we use a Page token. Meta's Pages guide says reading comments with the `from` field returns the commenter's name and **Page-scoped ID** (https://developers.facebook.com/docs/pages-api/comments-mentions). A Page-scoped ID is stable for that person on your Page, so it works for matching.
2. **Comment ids** are only returned to tokens that can do the MODERATE task on the Page (https://developers.facebook.com/docs/graph-api/reference/page-post/comments/). You are the admin, so this is fine.
3. **Some commenters can be hidden.** Meta says the comment total "can be greater than the actual number of comments returned due to comment privacy or deletion" (https://developers.facebook.com/docs/graph-api/reference/v23.0/object/comments). A comment with no `from` cannot be matched to a person, so it is **not counted** (the log says how many). If Facebook hides every commenter, the run fails on purpose instead of writing a wrong 0.
4. **Two different people with the same name** and no id would be matched as one only if Facebook gave no ids. With ids (normal), they stay separate.
5. **Latest Graph API version** (Dec 2026) is **v27.0**; v25 and v26 also still work (https://developers.facebook.com/docs/graph-api/changelog). The workflow uses v27.0. If Meta retires it, change `GRAPH_VERSION` in the workflow file.
6. **GitHub timing.** A schedule can run a few minutes late when GitHub is busy, and scheduled runs in a public repo are switched off after 60 days with no activity in the repo (https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows). The contest should end long before that. Anyone can also press Run workflow any time.
7. **The page** reads `data/count.json` every 60 seconds and has a backup copy path through raw.githubusercontent.com in case GitHub Pages is slow to rebuild.
8. I tested everything against a **pretend Facebook** (paging, repeat commenters, replies, a Page self-comment, 120 people). I have **not** run it against your real Page, because I do not have a token. Step 5.3 and step 8 are the real first tests.

## If something looks wrong
| What you see | What it means |
|---|---|
| Run is red, "code 190" | Token expired or invalid. Redo steps 3, 4, 6. |
| Run is red, "code 10 / 200 / 283" | Token missing a permission, or you are not the Page admin. Redo step 3 with all three permissions. |
| Run is red, "code 100" | FB_POST_ID is wrong. Redo step 5. |
| Run is red, "hid every commenter" | Wrong kind of token (needs a Page token) or the permission is missing. |
| Counter stays at a number | Check the Actions tab for the latest run; scheduled runs can be late. |
| Page says "couldn't load the latest count" | Your phone has no signal, or GitHub Pages is down. It retries every minute. |
