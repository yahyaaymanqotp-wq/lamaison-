# La Maison — Vercel + Supabase

This edition is adapted for deployment as a Vercel project with Supabase Postgres and Supabase Storage. It does not use the old JSON file or a long-running custom HTTP server.

## What is included

- Customer store at `/`.
- Admin dashboard at `/admin`.
- Product and category management.
- Order creation, order status updates, and stock changes.
- Atomic order placement and cancellation/restock using PostgreSQL RPC functions.
- Product photo uploads to the Supabase `product-images` public bucket.
- Server-side admin password and signed HttpOnly session cookie.
- The Supabase secret key is used only inside the Vercel Function. It must never be added to browser JavaScript or committed to Git.

## 1. Create the Supabase database

1. Create a Supabase project at https://supabase.com/dashboard.
2. Open **SQL Editor** in that project and create a new query.
3. Paste the full contents of `supabase/schema.sql` and run it once.
4. The script creates the categories, products, and orders tables, enables Row Level Security, creates the public image bucket, inserts example categories/products, and creates the order/stock RPC functions.
5. In **Project Settings → API Keys**, copy the Project URL and a server-side **Secret key**. The older `service_role` key is also accepted by this project, but never expose either key in frontend code.

The included example products are sample/demo content. Replace them in the admin panel after the first deployment.

## 2. Deploy the project to Vercel

The easiest route is to push this folder to a private GitHub repository, then import that repository from https://vercel.com/new. You can also deploy from the terminal using the Vercel CLI.

For a terminal deployment, open PowerShell in this project folder and run:

```powershell
npm install
npx vercel login
npx vercel
```

Follow the prompts to create/link the Vercel project. In the Vercel dashboard, open **Project → Settings → Environment Variables** and add these variables for Production, Preview, and Development as appropriate:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | Your Supabase Project URL |
| `SUPABASE_SECRET_KEY` | Your Supabase Secret key (server-only) |
| `ADMIN_PASSWORD` | A strong admin password, at least 12 characters |
| `SESSION_SECRET` | A random secret, at least 32 characters |

To generate `SESSION_SECRET` in PowerShell, run:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Copy the generated value into `SESSION_SECRET` in Vercel. Do not send it in chat or commit it to Git. Set `ADMIN_PASSWORD` yourself and keep it private.

Recommended Vercel project settings:

- Framework Preset: **Other**
- Build Command: leave empty (no frontend build is required)
- Output Directory: leave the default/empty. The static website files are in the project root.
- Install Command: `npm install` (default is fine)
- Node.js runtime: 22.x (specified in `package.json`)

After the environment variables are saved, deploy Production:

```powershell
npx vercel --prod
```

If you change environment variables later, redeploy the project so the new values are available to its Functions.

## 3. Open the live site

Vercel will show your deployment URL, for example `https://your-project.vercel.app`.

- Store: `https://your-project.vercel.app/`
- Admin: `https://your-project.vercel.app/admin`

Log in to the admin page using the `ADMIN_PASSWORD` value you entered in Vercel.

## 4. Local development with Vercel Functions

After linking the project with `npx vercel`, pull the Vercel environment variables to a local file:

```powershell
npx vercel env pull .env.local
npx vercel dev
```

Then open the local URL shown by Vercel CLI (usually `http://localhost:3000`). Keep `.env.local` private; it is ignored by Git.

## Important security notes

- `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` belongs only in Vercel Environment Variables. Never use it in `index.html`, `admin.html`, `js/`, or any browser-side code.
- Public read access is intended only for product images in the `product-images` bucket. Database tables have RLS enabled and no anonymous policies; all database access goes through the server-side API.
- Use a unique, long `ADMIN_PASSWORD` and `SESSION_SECRET`. Admin sessions are stored in a signed, HttpOnly, SameSite=Strict cookie and expire after 8 hours.
- The admin password is intentionally not stored in the Supabase database.
- Orders are placed and stock is decremented in a single Postgres transaction. Cancelling a placed order restores stock; reactivating a cancelled order checks stock before reserving it again.
- Before accepting real customer orders, replace demo products/prices, set delivery/payment policies, verify your contact details, and publish an appropriate privacy notice.

## File structure

```text
LaMaison-Vercel-Supabase/
├── index.html
├── admin.html
├── css/
│   ├── style.css
│   └── admin.css
├── js/
│   ├── store.js
│   └── admin.js
├── api/
│   └── index.js
├── supabase/
│   └── schema.sql
├── package.json
├── vercel.json
└── .env.example
```
