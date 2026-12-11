<!-- Help: one page, plain words (DESIGN.md, "Help page"). Open without signing in. Every
	statement here describes what the app does today; change it when the app changes. -->
<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const USING = [
		['getting-started', 'Getting started'],
		['accounts', 'Accounts'],
		['budget', 'How the budget works'],
		['cards', 'Credit cards'],
		['inbox', 'The Inbox and bank files'],
		['by-hand', 'Adding a transaction by hand'],
		['undo', 'Undo and redo']
	];
	const RUNNING = [
		['backups', 'Backups'],
		['login', 'Your login'],
		['address', 'The address setting (ORIGIN)'],
		['updating', 'Updating the app'],
		['simplefin', 'Bank sync with SimpleFIN']
	];
</script>

<svelte:head><title>Help · Tanuki</title></svelte:head>

<article class="help" id="top-of-help">
	<p class="back">
		{#if data.signedIn}<a href="/">Back to Tanuki</a>{:else}<a href="/signin">Back to sign in</a
			>{/if}
	</p>
	<h1>Help</h1>

	<nav aria-label="Contents" class="contents">
		<div>
			<h2>Using Tanuki</h2>
			<ul>
				{#each USING as [id, title] (id)}<li><a href="#{id}">{title}</a></li>{/each}
			</ul>
		</div>
		<div>
			<h2>Running it</h2>
			<ul>
				{#each RUNNING as [id, title] (id)}<li><a href="#{id}">{title}</a></li>{/each}
			</ul>
		</div>
	</nav>

	<h2 class="part">Using Tanuki</h2>

	<section id="getting-started">
		<h3>Getting started</h3>
		<p>
			A new Tanuki starts with a list of categories you can change, and your budget begins this
			month. The <strong>Get started</strong> card on the Inbox and Budget pages walks through four steps:
		</p>
		<ol>
			<li>
				<strong>Add your accounts.</strong> Use <strong>+ Add account</strong> at the bottom of the sidebar.
				Give each a name, say what kind it is, and enter its balance today.
			</li>
			<li>
				<strong>Look over your categories.</strong> On the Budget page, click a category or group
				name to rename it, move it, hide it or add another. Press <em>They look right</em> on the card
				when you're happy.
			</li>
			<li>
				<strong>Give your money a job.</strong> On the Budget page, type amounts in the Assigned column
				until Ready to Assign reaches $0.00.
			</li>
			<li>
				<strong>Bring in transactions.</strong> Drop a file from your bank on the Inbox, or add one by
				hand on an account's page.
			</li>
		</ol>
		<p>
			<em>Hide for now</em> on the card puts it away. Settings has a line to show it again.
		</p>
	</section>

	<section id="accounts">
		<h3>Accounts</h3>
		<p>There are four kinds:</p>
		<ul>
			<li>
				<strong>Checking or savings</strong>: money you can spend or save. It is part of your
				budget.
			</li>
			<li>
				<strong>Credit card</strong>: part of your budget. Spending on it comes out of your
				categories.
			</li>
			<li>
				<strong>Loan or mortgage</strong>: tracked, not budgeted. After you add it, its own page
				asks for the interest rate, payment and what you owe.
			</li>
			<li>
				<strong>Investment or other</strong>: tracked only. It counts toward your net worth but not
				your budget.
			</li>
		</ul>
		<p>
			The balance you type becomes a <em>Starting Balance</em> transaction dated today. For a
			checking or savings account it is added to Ready to Assign. For a credit card you type what
			you owe; that debt does not reduce Ready to Assign (see <a href="#cards">Credit cards</a>).
		</p>
		<p>
			The sidebar groups accounts as Cash, Credit cards and Tracking. Drag an account to put it in a
			different order. To stop using one, open its page, press the <strong>⋯</strong> menu and
			choose
			<em>Close account…</em>. A budget account must be at $0.00 first. A closed account moves to
			<em>Closed</em> in the sidebar and can be reopened from its page.
		</p>
	</section>

	<section id="budget">
		<h3>How the budget works</h3>
		<p>
			<strong>Ready to Assign</strong> is money in your checking and savings accounts that has not
			been given a job yet. You give it one by typing an amount in a category's
			<strong>Assigned</strong> box. You can only assign money you have.
		</p>
		<p>Each category row shows three amounts:</p>
		<ul>
			<li><strong>Assigned</strong>: what you set aside for it this month.</li>
			<li><strong>Activity</strong>: what you spent from it (or received into it) this month.</li>
			<li>
				<strong>Available</strong>: what is left. It carries over to the next month, so unspent
				money stays where you put it.
			</li>
		</ul>
		<p>
			If you spend more than a category has, its Available turns red and stays negative until you
			cover it. Click the Available amount to <em>cover</em> it from another category, or to
			<em>move</em> extra money somewhere else. Use the arrows at the top to change month. You can plan
			up to a year ahead.
		</p>
		<p>
			Click a category's name to open its side panel: set a target (for example a monthly amount, or
			an amount by a date), see where its money went, or add a note. The <em>Auto-assign</em> button fills
			Assigned to meet your targets.
		</p>
		<p>
			Spending in a budget account that has no category yet is not counted in the budget. The Budget
			page says how many there are and links to the Inbox, where you can categorize them.
		</p>
	</section>

	<section id="cards">
		<h3>Credit cards</h3>
		<p>
			When you spend on a card, the amount comes out of the category you chose, as for any purchase.
			The same amount moves into the card's <strong>payment category</strong>, in the
			<em>Credit Card Payments</em> group. That way the money to pay the card is set aside as you spend.
		</p>
		<p>
			To pay the card, record the payment as a <strong>transfer</strong> from your checking account
			to the card: on the payment's row, open its menu and choose
			<em>Transfer to or from an account…</em>. The payment comes out of the card's payment
			category.
		</p>
		<p>
			If the card owes more than its payment category holds, for example because you started with a
			balance owing, a note at the top of the Budget page says so. It has a button to cover the
			difference from Ready to Assign.
		</p>
	</section>

	<section id="inbox">
		<h3>The Inbox and bank files</h3>
		<p>
			Download your recent transactions from your bank's website, then drop the file anywhere on the
			Inbox page (or use <em>Import files</em>). You can also drop it on an account's page, and it
			goes into that account. Tanuki reads <strong>OFX, QFX and QBO</strong> files from any bank
			that offers them. It also reads <strong>CSV</strong> files in the layouts of RBC, CIBC and Wealthsimple;
			for another bank's CSV it says it does not recognise the layout, so use OFX or QFX if the bank has
			it.
		</p>
		<p>
			The first time a file comes in, Tanuki asks which account it belongs to and remembers the
			account number inside it, so the next file goes there on its own. A file for one account is
			refused if you drop it on a different one.
		</p>
		<p>
			New transactions count toward your balances and budget straight away, so your balances match
			the bank. <strong>Approving</strong> only confirms the payee and category. Tanuki suggests
			both from your history.
			<em>Approve ready</em> approves the ones it is sure about; new payees and possible duplicates wait
			for you.
		</p>
		<p>
			If a downloaded transaction matches one that is already there (same amount, within three
			days), Tanuki links them instead of adding it twice. Something that might be a duplicate is
			flagged for you to decide. After a file with a balance in it, Tanuki compares that balance
			with its own and tells you if they differ.
		</p>
	</section>

	<section id="by-hand">
		<h3>Adding a transaction by hand</h3>
		<p>
			On an account's page, press <strong>Add transaction</strong>. Give the date, payee, amount
			(money out or money in) and, for a budget account, a category. It is approved as you enter it.
			When your bank's file later brings the same transaction (same amount, within a few days),
			Tanuki matches the two rather than adding another.
		</p>
	</section>

	<section id="undo">
		<h3>Undo and redo</h3>
		<p>
			Every change you make is one step: approving, assigning, moving money, adding an account and
			so on. The two arrows at the top of the sidebar undo and redo, and say what they will do. The
			keys <kbd>Ctrl</kbd>+<kbd>Z</kbd> and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>
			(<kbd>Cmd</kbd> on a Mac) do the same outside of text boxes. The last 100 steps are kept, even if
			you close the page. Changing something after an undo drops what you could have redone. Changes in
			Settings and signing in or out are not steps.
		</p>
	</section>

	<h2 class="part">Running it</h2>
	<p class="muted">
		These are for whoever runs the Tanuki server. Commands are typed in a terminal in the folder
		that holds <code>compose.yaml</code>.
	</p>

	<section id="backups">
		<h3>Backups</h3>
		<p>
			Once a day Tanuki saves a whole copy of your data in <code>data/backups</code>, named like
			<code>tanuki-2026-12-01.db</code>. It keeps the newest 30 and the first copy of every month.
			Before an update changes how the data is stored, it makes another copy named
			<code>tanuki-before-update-…</code>. Settings → <em>Your login and data</em> shows when the
			last copy was made and has <em>Back up now</em>. The line turns red if there has been no copy
			for two days.
		</p>
		<p>
			To go back to a copy, stop Tanuki, put the copy in place of the database, and start it again
			(Tanuki runs as user 1000, so the <code>chown</code> line gives it the file):
		</p>
		<pre>docker compose stop
cp data/backups/tanuki-2026-12-01.db data/tanuki.db
chown 1000:1000 data/tanuki.db
rm -f data/tanuki.db-wal data/tanuki.db-shm
docker compose start</pre>
		<p>
			Logins are kept separately in <code>data/server.db</code>. The folder <code>data</code> also
			holds
			<code>secret.key</code>, which protects a saved bank connection and is not part of the daily
			copies. Back up the whole <code>data</code> folder as well, for example with your server's own backups.
		</p>
	</section>

	<section id="login">
		<h3>Your login</h3>
		<p>
			Your name at the bottom of the sidebar opens <em>Your account</em>: change your password, see
			the devices that are signed in and sign one out. A device stays signed in for 30 days after
			its last visit. Passwords need at least 10 characters. After five wrong passwords for an
			email, sign-in pauses for 15 minutes.
		</p>
		<p>
			<strong>Forgot your password?</strong> On the server, run this with your email. It prints a link
			that works once, for an hour:
		</p>
		<pre>docker exec tanuki node bin/reset-link.mjs you@example.com</pre>
		<p>Open the link in a browser to choose a new password. Every device is signed out.</p>
	</section>

	<section id="address">
		<h3>The address setting (ORIGIN)</h3>
		<p>
			Tanuki must know the address you type to open it. Set <code>ORIGIN</code> in the file named
			<code>.env</code> beside <code>compose.yaml</code>, exactly as you type it:
		</p>
		<ul>
			<li>on the same computer: <code>ORIGIN=http://localhost:3000</code></li>
			<li>
				on your home network: <code>ORIGIN=http://192.168.1.20:3000</code> (the server's address and port)
			</li>
			<li>
				behind a reverse proxy such as Nginx Proxy Manager or Caddy:
				<code>ORIGIN=https://tanuki.example.com</code>
			</li>
		</ul>
		<p>
			If it is missing or different, every form is refused with
			<em>"Cross-site POST form submissions are forbidden"</em>. Fix <code>ORIGIN</code>, then run
			<code>docker compose up -d</code>. The same file sets <code>TZ</code>, your time zone (when
			"today" starts and when the nightly backup runs), and <code>TANUKI_PORT</code>.
		</p>
	</section>

	<section id="updating">
		<h3>Updating the app</h3>
		<p>Get the new version of the code, then rebuild and restart:</p>
		<pre>git pull
docker compose up -d --build</pre>
		<p>
			Your <code>data</code> folder is not touched. If the new version changes how data is stored,
			Tanuki makes a copy first (see <a href="#backups">Backups</a>) and then updates it when it
			starts.
		</p>
	</section>

	<section id="simplefin">
		<h3>Bank sync with SimpleFIN</h3>
		<p>
			Instead of downloading files, you can use <strong>SimpleFIN Bridge</strong>, a separate paid
			service that Tanuki reads from. It is optional, and files keep working for any account. In
			Settings, open <em>Bank connection</em>, paste the one-time setup token from SimpleFIN, and
			choose which Tanuki account each bank account belongs to.
		</p>
		<p>
			Tanuki then fetches new transactions once a day, and <em>Fetch now</em> on the Inbox does it
			straight away. They go through the same steps as a downloaded file. Tanuki only reads: it
			cannot move money. If a bank stops reporting, or SimpleFIN needs you to reconnect it, the
			Inbox and Settings say so. The connection is stored encrypted using
			<code>data/secret.key</code>. If that key is lost, you just connect again with a new token.
		</p>
	</section>

	<p class="back top"><a href="#top-of-help">Back to top</a></p>
</article>

<style>
	.help {
		width: min(760px, 100%);
		align-self: start;
		line-height: 1.55;
	}
	.back {
		margin: 0 0 8px;
	}
	h1 {
		margin: 0 0 12px;
	}
	.contents {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 16px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 18px;
		margin-bottom: 24px;
	}
	.contents h2 {
		margin: 0 0 6px;
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--muted, inherit);
	}
	.contents ul {
		margin: 0;
		padding-left: 18px;
	}
	.part {
		margin: 32px 0 8px;
		font-size: 1.25rem;
		border-bottom: 1px solid var(--line);
		padding-bottom: 6px;
	}
	section {
		margin: 0 0 24px;
		scroll-margin-top: 16px;
	}
	h3 {
		margin: 0 0 6px;
		font-size: 1.05rem;
	}
	p,
	ul,
	ol {
		margin: 0 0 10px;
	}
	pre,
	code,
	kbd {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-size: 0.88em;
	}
	pre {
		background: var(--surface-2, var(--surface));
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 10px 12px;
		overflow-x: auto;
		margin: 0 0 10px;
	}
	code,
	kbd {
		background: var(--surface-2, var(--surface));
		border-radius: 4px;
		padding: 1px 5px;
	}
	.top {
		margin-top: 8px;
	}
</style>
