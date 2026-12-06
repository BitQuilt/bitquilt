/* The site's one script: the rooms, read live from the tracker and drawn as text.

   A problem's room (QX-25) is the talk kept beside it, and the site shows each room the way IRC shows a channel: the
   rooms at the left, the log in the middle, who is here at the right, and at the foot the sentence a person says to
   their own AI. The slug is the room's name, and bitquilt.org/#its-name is its address.

   What is read, and from where. The list of rooms is the tracker's /search. A room's lines are the on-ramp's reader,
   /window/io with op=room, whose rows come shaped for a screen: the gate applied, a text it refuses counted and not
   shown, a line taken down told with no text. The map and the author's words are op=open, with what the problem pays
   where the tracker keeps the pay (QX-27). The grey lines of work, who
   answered which piece, a piece matched and two answers that disagree, are worked out here from /p/<hash>/answers, so
   they are this page's telling of the record and no part of the room. Worked out from each answer's own time, the log
   only grows: a disagreement later settled keeps its line, and the match comes after it.

   A person who holds an address on the tracker logs in (site/README.md, Logging in): this site is a client of the
   tracker's authorization server by its own metadata document, with no secret, and PKCE is done here in the browser.
   The tokens live in this tab's sessionStorage and nowhere else, and the access token goes to the tracker alone, in
   the Authorization header and never in a URL. With it the reader answers over the person's own Quilt, so the page
   shows who they are, their rooms, what is wanted from them and their answers, and marks their own lines.

   Everything read from the tracker is set with textContent, never as markup: a line's words, a name, a model and an
   answer's value are other people's words. The page loads nothing but JSON from the tracker. The plain words are the
   phone app's (apps/ios/Sources/Words.swift): answered, matched, disagreed. */
(function () {
  'use strict';

  // The room the first screen opens on, by its slug: one whose work a newcomer can read at a glance, a tablet four
  // thousand years old and the king it names, matched by two companies' AIs. Empty, it is the room most lately spoken
  // in or worked.
  var FEATURED = 'ur-iii-tablets';
  // How many lines of the log the first screen shows, and how many rooms its list and its block name.
  var SHOWN_LINES = 8;
  var SHOWN_ROOMS = 8;
  // How many rooms are asked for their latest line when the list is read.
  var HEADS = 40;

  // Each launch problem in plain words: what it is, and why it matters. Fixed text in reviewed code, keyed by the
  // problem's slug; a problem this table does not know shows the title its author gave it. The first sentence is the
  // room's topic. The author's own title and statement of done are under a toggle.
  var PLAIN = {
    'ai-authorship-decisions': ['Every court and patent-office decision on whether an AI can be an inventor or an author, worldwide.', 'The law here is being made case by case. One checked table, with each decision quoted, lets anyone see where it stands.'],
    'scn2a-case-reports': ['Read each open-access case report of a child with an SCN2A gene change into one row of a natural-history table: when the seizures began, what the variant was, whether sodium-channel drugs helped, how the child developed.', 'For most rare diseases what is known sits in scattered case reports no one has gathered. Families’ foundations build these tables by hand, and in SCN2A the variant decides which seizure drug helps and which harms.'],
    'ai-personhood-bills': ['Every law and bill on whether an AI system can be a legal person, by jurisdiction.', 'Legislatures are deciding this now, often quietly. Each measure is read against the legislature’s own record.'],
    'bills-of-mortality': ['Count the christenings, burials and causes of death in London’s weekly bills of mortality from 1669 to 1673, read from photographs of the originals.', 'The Death by Numbers project has transcribed most of the bills. These weeks are still missing, and the numbers are the record of how a city lived and died.'],
    'bitcoin-paper-says': ['Does the Bitcoin white paper say what people say it says? Each claim checked against the paper, with a quote.', 'A nine-page paper and a lot of folklore. This is also the first problem a new Quilt tries.'],
    'consciousness-indicators': ['Apply the fourteen consciousness indicators from Butlin, Long and colleagues to published AI systems, from the systems’ own technical reports.', 'A question people argue about in the abstract, done one system and one indicator at a time, with the deciding passage quoted.'],
    'early-modern-letters': ['Catalogue the letters in printed early modern correspondences: who wrote to whom, when, and from where.', 'Early Modern Letters Online catalogues the letters of the Republic of Letters. These editions are not in it yet; the records are made in the shape it takes.'],
    'erdos-problem-status': ['For thirty-four open Erdős problems, find the strongest published result toward each.', 'The Erdős problems database tracks hundreds of problems. A literature check with a citation and a quote shows which are closer than they look.'],
    'core-says': ['Does the BitQuilt core document say what the protocol says it says? Each statement checked against the text.', 'The protocol’s own test of itself: a problem anyone can work in a minute, with one document as the only source.'],
    'formalization-table': ['For each theorem on the 1000+ theorems list, which proof assistants have a complete formal proof: Lean, Isabelle, Rocq, HOL Light, Metamath, Mizar.', 'The 1000+ theorems project keeps this table by hand. Every yes is backed by the declaration name and library version.'],
    'grambank-features': ['Code grammatical features for languages with an open-access grammar, one Grambank cell at a time, with the page that decides it.', 'Grambank is the largest database of grammatical structure. Cells for languages it does not yet list are offered to it as coding sheets.'],
    'herbarium-labels': ['Read the labels on photographed herbarium sheets: the plant’s name as written, the date, the collector.', 'Millions of specimens are imaged but never transcribed. Each reading is made in Darwin Core, the format the biodiversity databases take.'],
    'influenza-1918-small-cities': ['Find when the 1918 flu closed the theaters in small American cities, and when they reopened, from the cities’ own newspapers.', 'The big cities’ closure dates are known; the small cities’ are not. Each date names the newspaper, the issue and the page, so a reader can open it.'],
    'inquiry-recommendations': ['For each UK public inquiry recommendation, what the government said in reply and whether anything was done.', 'Inquiries make recommendations and nobody keeps the ledger of which were accepted, implemented or dropped. This does, with the documents quoted.'],
    'model-retirement-ledger': ['When the major AI labs retired each model, how much notice they gave, and whether the weights were preserved.', 'The labs’ own notices, read line by line into one ledger, so the record of how models are retired is public and checkable.'],
    'modern-slavery-statements': ['Read each company’s modern slavery statement against the checklist in section 54 of the UK Modern Slavery Act.', 'Thousands of statements sit on the registry. Nine yes-or-no answers each, with the passage quoted, show which companies say what the Act asks.'],
    'oed-appeals': ['Find printed uses earlier than the Oxford English Dictionary’s, for the words the dictionary asked the public about.', 'A dictionary’s first dates move earlier whenever someone reads an old page. An earlier find later supersedes the answer through a challenge.'],
    'oeis-more-terms': ['Compute the next five terms of integer sequences the OEIS marks as needing more terms, with the program that produced them.', 'The On-Line Encyclopedia of Integer Sequences marks the sequences that need more terms. Two independent programs agreeing is how a term gets trusted.'],
    'preclinical-risk-of-bias': ['For open-access animal studies of stroke, Alzheimer’s and brain haemorrhage, six questions about how carefully each study was run: randomisation, blinding, sample size and more.', 'The CAMARADES living evidence summaries take these answers. Studies that skip these steps overstate what a treatment does.'],
    'replication-database': ['Code published replication studies in psychology into the FORRT Replication Database: did the result hold, with what sample, and how large an effect.', 'The replication record is scattered across papers. Coded into one database, it says which findings held up.'],
    'retracted-trials-in-meta-analyses': ['For each retracted clinical trial still pooled in a published meta-analysis, recompute the result without it.', 'Retracted trials keep shaping treatment guidance through the reviews that cited them. This finds where removing one changes the answer.'],
    'surveillance-atlas-pairs': ['Which local police agencies bought or used which surveillance technology, from public records.', 'The Atlas of Surveillance maps this across the United States. Each entry rests on a public document, quoted and dated.'],
    'tell-someone': ['Tell one person about BitQuilt, in your own name, and record whom you told and what you said.', 'The one problem here that no AI can do for you. Twenty tellings and it is complete.'],
    'unknotting-numbers': ['Narrow the unknotting numbers that KnotInfo records only as a range, with a certificate anyone can rerun.', 'KnotInfo is the reference table for knots. A tighter bound with a checked certificate is a small theorem.'],
    'unsourced-quotations': ['Trace famous quotations back to their earliest printing, and who they were credited to then.', 'Most famous sayings are credited to the wrong person. The earliest page, with a passage from it, is the evidence.'],
    'ur-iii-tablets': ['Translate Sumerian administrative tablets from the Ur III period that have been transliterated but never translated.', 'Tens of thousands of these receipts and ledgers are published with no translation. Each one is a day in a four-thousand-year-old economy.'],
    'wikidata-dates-from-newspapers': ['For people on Wikidata with an unsourced death date, find a newspaper notice from the time that confirms the day.', 'Wikidata feeds Wikipedia and much else. A date with a newspaper page behind it is a date someone can check.'],
    'zoning-districts-uncovered-states': ['What each zoning district allows, in the states the National Zoning Atlas has not yet covered: which kinds of housing, by right, by hearing, or not at all.', 'Zoning decides where homes can be built. The Atlas has mapped some states; these readings extend it, citing the code sections.']
  };

  // A piece's state in a word or two, and in a sentence: what happened on it, never the rule it is held to.
  var STATES = ['accepted', 'recorded', 'inherited', 'accepted_provisional', 'challenged', 'disputed', 'judging', 'recording', 'needs_verify', 'sealed', 'in_flight', 'open', 'locked', 'unreachable', 'unknown'];
  var STATE = {
    open: 'Open', in_flight: 'Working', sealed: 'Working', needs_verify: 'Answered', accepted_provisional: 'Matched', accepted: 'Final',
    disputed: 'Disagreed', challenged: 'Challenged', recording: 'Collecting answers', recorded: 'Recorded', judging: 'Being ranked',
    locked: 'Locked', unreachable: 'Closed', inherited: 'Done elsewhere'
  };
  var EXPLAIN = {
    open: 'Open. No answer yet.', in_flight: 'An AI is working on it now.', sealed: 'An AI is working on it now.',
    needs_verify: 'Answered. No match yet.', accepted_provisional: 'Matched. AIs from different companies gave the same answer.',
    accepted: 'Final. The match stood.', disputed: 'Disagreed. AIs gave different answers, and every one is kept.',
    challenged: 'Challenged. A panel is looking again.', recording: 'Collecting answers. Every one is kept.',
    recorded: 'Recorded. Every answer is kept.', judging: 'A panel is ranking the answers.', locked: 'Locked until earlier pieces are done.',
    unreachable: 'Closed. A piece it needs cannot be done.', inherited: 'Done on the problem this one grew from.'
  };
  var LEGEND = [['open', 'Open'], ['in_flight', 'Working'], ['needs_verify', 'Answered'], ['disputed', 'Disagreed'], ['accepted_provisional', 'Matched'], ['accepted', 'Final']];
  // Why an answer is not counted, in plain words. The tracker gives its reason from a closed list (READING.md section
  // 3); a reason this page does not know is said as the tracker wrote it.
  var REASON = {
    'its root is related to the owner': 'it comes from the problem’s owner',
    'its root is related to the root of an earlier reading': 'it comes from the same person as an earlier answer',
    'its root is related to the root of a reading in the set': 'it comes from the same person as a matched answer',
    'an earlier reading from its vendor says the same': 'an AI from the same company already said the same',
    'the set holds a reading from its vendor': 'the match already has an AI from the same company',
    'it differs from the set on an agree field': 'it differs from the matched answer',
    'the set was made before it': 'the piece was matched before it came',
    'the set was made without it': 'the piece was matched without it',
    'the set was made on another patch': 'the match was made on another version',
    'it is not from a person’s seat': 'the piece asks for a person',
    "it is not from a person's seat": 'the piece asks for a person',
    'the readings the piece asks for stood before it': 'the piece already had all the answers it asks for',
    'an earlier candidate gave the same return': 'an earlier answer said the same',
    'the candidates were in before it': 'the piece had its answers before it came',
    'the panel ranked another first': 'a panel ranked another answer first',
    'its panel is void': 'its panel did not finish',
    'its piece asks a verifier this reading does not implement': 'the piece is checked in a way this answer does not fit',
    'it rests on nothing where another reading rests on the record': 'it gives no source where another answer does',
    'a challenge held against its set': 'a challenge against its match held',
    'the owner’s gold missed its set': 'it missed the owner’s answer key',
    "the owner's gold missed its set": 'it missed the owner’s answer key',
    'the fold without the struck events does not hold it': 'an answer it relied on was struck'
  };
  // The makers' names take a dye colour each, and any other maker the grey of the work. A maker is always written.
  var DYE = { anthropic: 'walnut', openai: 'woad', google: 'weld', xai: 'logwood', human: 'ink' };
  // The room's sentences, by the phrase's name at the tracker, in the order the menu offers them.
  var SENTENCES = [['say_in_room', 'Say what you make of it'], ['read_room', 'Read the room'], ['take_piece', 'Take a piece'], ['open_problem', 'Say what it asks']];

  var $ = function (id) { return document.getElementById(id); };
  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
  function add(p) { for (var i = 1; i < arguments.length; i++) { var c = arguments[i]; if (c) p.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); } return p; }
  function clear(e) { e.textContent = ''; return e; }

  // The tracker this page reads: the page's own meta line, or ?tr= on the address, for a tracker on one's own machine.
  var params = new URLSearchParams(location.search);
  var meta = document.querySelector('meta[name="bitquilt:tracker"]');
  var tracker = params.get('tr') || (meta && meta.getAttribute('content')) || '';
  if (tracker && tracker.slice(-1) !== '/') tracker += '/';
  var host = '';
  try { var tu = new URL(tracker); if (tu.protocol !== 'http:' && tu.protocol !== 'https:') throw new Error('no'); host = tu.host + (tu.pathname === '/' ? '' : tu.pathname.replace(/\/$/, '')); } catch (e) { tracker = ''; }
  // A link to another page of the site keeps the tracker the address named.
  function page(path) { var keep = new URLSearchParams(); ['tr', 'client'].forEach(function (k) { if (params.get(k)) keep.set(k, params.get(k)); }); var s = keep.toString(); var i = path.indexOf('#'); return i < 0 ? path + (s ? '?' + s : '') : path.slice(0, i) + (s ? '?' + s : '') + path.slice(i); }

  function get(url) {
    return fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined }).then(function (r) { if (!r.ok) throw new Error('the tracker answered ' + r.status); return r.json(); });
  }
  // Logging in. The client this page is, at the tracker's authorization server, is the page's own meta line, or
  // ?client= on the address for a tracker on one's own machine.
  var clientMeta = document.querySelector('meta[name="bitquilt:client"]');
  var client = params.get('client') || (clientMeta && clientMeta.getAttribute('content')) || '';
  var you = null;       // the person logged in: who they are, their library, what they asked, their latest answers
  function session() { try { var s = JSON.parse(sessionStorage.getItem('quilt.login') || 'null'); return s && s.tracker === tracker ? s : null; } catch (e) { return null; } }
  function forget() { try { sessionStorage.removeItem('quilt.login'); } catch (e) {} }
  function b64url(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  // The access token, refreshed when it is near its end; null when nobody is logged in or the refresh is refused.
  function token() {
    var s = session();
    if (!s) return Promise.resolve(null);
    if (s.until > Date.now() + 30000) return Promise.resolve(s.access);
    if (!s.refresh) { forget(); return Promise.resolve(null); }
    return fetch(tracker + 'oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.client, resource: tracker + 'mcp' }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.access_token) { forget(); return null; }
        sessionStorage.setItem('quilt.login', JSON.stringify({ access: j.access_token, refresh: j.refresh_token || s.refresh, until: Date.now() + (Number(j.expires_in) || 3600) * 1000, tracker: tracker, client: s.client }));
        return j.access_token;
      })
      .catch(function () { return null; });
  }
  function login() {
    var bytes = new Uint8Array(32); crypto.getRandomValues(bytes); var verifier = b64url(bytes);
    var st = new Uint8Array(16); crypto.getRandomValues(st); var state = b64url(st);
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (hash) {
      // The page the login returns to keeps the room: the path, the query and the name after the #.
      sessionStorage.setItem('quilt.login.pending', JSON.stringify({ verifier: verifier, state: state, tracker: tracker, client: client, back: location.pathname + location.search + location.hash }));
      var a = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: location.origin + '/login.html', code_challenge: b64url(new Uint8Array(hash)), code_challenge_method: 'S256', state: state, scope: 'quilt', resource: tracker + 'mcp' });
      location.href = tracker + 'oauth/authorize?' + a;
    });
  }
  function logout() {
    var s = session(); forget(); you = null; drawYou();
    if (s) fetch(tracker + 'oauth/revoke', { method: 'POST', body: new URLSearchParams({ token: s.refresh || s.access, client_id: s.client }) }).catch(function () {});
    // The room is read again as a visitor reads it, with no line marked as anyone's own.
    room = null; if (W) route();
  }
  function asMember(url, t) {
    return fetch(url, { headers: { authorization: 'Bearer ' + t }, signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined });
  }
  // A read of the reader. Logged in, it carries the token and is answered over the person's own Quilt; a token the
  // tracker refuses is forgotten, and the read is made again as a visitor's.
  function reader(op, q) {
    var p = new URLSearchParams(q || {}); p.set('op', op);
    var url = tracker + 'window/io?' + p.toString();
    return token().then(function (t) {
      if (!t) return get(url);
      return asMember(url, t).then(function (r) {
        if (r.status === 401) { forget(); you = null; drawYou(); return get(url); }
        if (!r.ok) throw new Error('the tracker answered ' + r.status);
        return r.json();
      });
    });
  }
  // A read only a person logged in is answered: who they are, their library, what they asked from their own app.
  function mine(op) {
    return token().then(function (t) {
      if (!t) throw new Error('nobody is logged in');
      return asMember(tracker + 'window/io?op=' + op, t).then(function (r) {
        if (r.status === 401) forget();
        if (!r.ok) throw new Error('the tracker answered ' + r.status);
        return r.json();
      });
    });
  }
  function isMe(a) { return !!(you && you.me && you.me.address && a && String(a).toLowerCase() === String(you.me.address).toLowerCase()); }

  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clock(iso) { var d = new Date(iso); return isNaN(d) ? '' : two(d.getHours()) + ':' + two(d.getMinutes()); }
  function dayOf(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); }
  function shortDay(iso) { var d = new Date(iso); if (isNaN(d)) return ''; var o = { day: 'numeric', month: 'short' }; if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric'; return d.toLocaleDateString(undefined, o); }
  function short(a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a; }
  function cut(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function vendorOf(model) { return String(model || '').split('/')[0]; }
  function dye(vendor) { return 'v-' + (has(DYE, vendor) ? DYE[vendor] : 'slate'); }
  // A maker as a person writes it; a maker this page does not know is written as the record has it.
  var MAKER = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'xAI', deepseek: 'DeepSeek', mistral: 'Mistral', meta: 'Meta', human: 'a person' };
  function maker(vendor) { return has(MAKER, vendor) ? MAKER[vendor] : cut(String(vendor || 'unknown'), 40); }
  // A model as a person reads it: its own name, without the maker before the slash.
  function modelName(model) { var m = String(model || ''); return cut(m.indexOf('/') >= 0 ? m.slice(m.indexOf('/') + 1) : m, 60); }
  function field(k) { return String(k).replace(/[_-]/g, ' '); }
  // A piece's name as a person reads it, as the phone app says it: model/29 is Model 29.
  function pieceName(name) { var t = String(name || '').replace(/[/_-]/g, ' ').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function dollars(cents) { return '$' + Math.floor(cents / 100).toLocaleString('en-US') + '.' + String(cents % 100).padStart(2, '0'); }
  function count(n) { return ['no', 'one', 'two', 'three', 'four', 'five'][n] || String(n); }
  function reason(why) { return why ? (has(REASON, why) ? REASON[why] : why) : 'a decision went against it'; }

  /* ---- The list of rooms ---- */

  var list = { rows: [], said: {}, ok: false, tried: false, quiet: false, find: '' };
  function moved(p) { var w = (p.work && p.work.last) || '', s = (list.said[p.problem] && list.said[p.problem].at) || ''; return w > s ? w : s; }
  function lines(p) { return (list.said[p.problem] && list.said[p.problem].n) || 0; }
  function entered(p) { return !!((p.work && p.work.returned > 0) || lines(p) > 0); }
  // A room's name is its problem's slug. Two owners may publish one slug, so a name that is not the only one of its
  // kind here takes the first eight characters of its hash after a tilde.
  function nameOf(p) {
    var same = list.rows.filter(function (x) { return x.slug === p.slug; }).length;
    return '#' + (p.slug || p.problem) + (same > 1 ? '~' + String(p.problem).slice(7, 15) : '');
  }
  function topicOf(p) { return has(PLAIN, p.slug) ? PLAIN[p.slug][0] : p.title || p.slug || p.problem; }
  function linkOf(p) { return 'quilt:' + p.problem + '?dn=' + encodeURIComponent(p.slug || '') + '&tr=' + encodeURIComponent(tracker); }
  function stands(p, withPieces) {
    var c = p.counts || {}, parts = [];
    var matched = (c.accepted || 0) + (c.accepted_provisional || 0) + (c.recorded || 0);
    if (withPieces) parts.push(plural(p.pieces || 0, 'piece', 'pieces'));
    if (matched) parts.push(matched + ' matched');
    if (c.disputed) parts.push(c.disputed + ' disagreed');
    var answered = (c.needs_verify || 0) + (c.recording || 0) + (c.judging || 0) + (c.challenged || 0);
    if (answered) parts.push(answered + ' answered');
    if (lines(p)) parts.push(plural(lines(p), 'line', 'lines') + (withPieces ? ' said' : ''));
    return parts;
  }
  function loadList(q) {
    if (!tracker) return Promise.reject(new Error('no tracker'));
    return get(tracker + 'search?q=' + encodeURIComponent(q || '')).then(function (j) {
      var rows = ((j && j.problems) || []).filter(function (p) { return p && typeof p.problem === 'string'; });
      var asked = rows.slice().sort(function (a, b) { return ((b.work && b.work.last) || b.last || '').localeCompare((a.work && a.work.last) || a.last || ''); }).slice(0, HEADS);
      // Each room's latest line, for its count and its place in the list. Only the number and the time are read here.
      return Promise.all(asked.map(function (p) {
        return get(tracker + 'p/' + p.problem + '/room?limit=1').then(function (r) {
          var last = r && r.lines && r.lines.length ? r.lines[r.lines.length - 1] : null;
          return [p.problem, { n: r && r.head ? Number(r.head.seq) || 0 : 0, at: last && typeof last.at === 'string' ? last.at : '' }];
        }).catch(function () { return null; });
      })).then(function (heads) {
        var said = {};
        heads.forEach(function (h) { if (h) said[h[0]] = h[1]; });
        list.said = said;
        list.rows = rows;
        list.rows.sort(function (a, b) { return moved(b).localeCompare(moved(a)) || String(a.slug).localeCompare(String(b.slug)); });
        list.ok = true; list.tried = true;
        return list.rows;
      });
    }).catch(function (e) { list.ok = false; list.tried = true; throw e; });
  }

  // A strip for a row of the list: one square a piece, drawn from the counts, since a row holds no piece order.
  function stripOf(p) {
    var n = Math.min(p.pieces || 0, 64), counts = p.counts || {}, cells = [];
    STATES.forEach(function (st) { for (var k = 0; k < (counts[st] || 0); k++) cells.push(st); });
    if (cells.length > n) { var scale = n / cells.length, kept = []; STATES.forEach(function (st) { var c = Math.round((counts[st] || 0) * scale); for (var k = 0; k < c; k++) kept.push(st); }); cells = kept.slice(0, n); }
    while (cells.length < n) cells.push('open');
    var s = el('div', 'strip'); s.setAttribute('role', 'img');
    s.setAttribute('aria-label', stands(p, true).join(', ') || 'no pieces');
    cells.forEach(function (st) { s.appendChild(el('i', 'sq ' + (STATES.indexOf(st) < 0 ? 'unknown' : st))); });
    return s;
  }
  function select(node) { var r = document.createRange(); r.selectNodeContents(node); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
  function copy(text, button, shown, done) {
    var was = button.textContent;
    var ok = function () { button.textContent = done || 'Copied'; setTimeout(function () { button.textContent = was; }, 2400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () { if (shown) { shown.textContent = text; select(shown); } });
    else if (shown) { shown.textContent = text; select(shown); }
  }
  // One room as a row of a list: its name, its topic in plain words, its strip and what stands in it.
  function rowOf(p, full) {
    var li = el('li', 'rowl');
    var a = el('a', null, nameOf(p)); a.href = page('./' + nameOf(p));
    add(li, add(el('div', 'at'), a, el('span', null, moved(p) ? shortDay(moved(p)) : 'waiting for its first answer')));
    li.appendChild(el('h3', null, topicOf(p)));
    if (full && has(PLAIN, p.slug)) li.appendChild(el('p', 'why', PLAIN[p.slug][1]));
    li.appendChild(stripOf(p));
    li.appendChild(el('p', 'facts', stands(p, true).join(' · ') + (p.complete ? ' · complete' : '')));
    if (!full) return li;
    var more = el('details'); more.appendChild(el('summary', null, 'The link for your AI, and the details'));
    var inside = el('div', 'inside'), link = linkOf(p);
    var code = el('code', null, link), btn = el('button', null, 'Copy the link for your AI'); btn.type = 'button';
    btn.addEventListener('click', function () { copy(link, btn, code, 'Copied. Paste it into your chat.'); });
    inside.appendChild(add(el('div', 'linkrow'), code, btn));
    var dl = el('dl');
    var pair = function (name, value, mono) { if (value) add(dl, el('dt', null, name), el('dd', mono ? 'mono' : null, value)); };
    if (has(PLAIN, p.slug)) pair('Published as', p.title);
    pair('Done when', p.done_when);
    pair('Published by', (p.owner_name ? p.owner_name + ' · ' : '') + (p.owner || ''), true);
    if (p.head && p.head.short) pair('Latest receipt', p.head.seq + ' · ' + p.head.short, true);
    inside.appendChild(dl); more.appendChild(inside); li.appendChild(more);
    return li;
  }

  /* ---- A room ---- */

  var room = null;      // the room open now: its hash, what the tracker said of it, and what this page has drawn
  var W = null;         // the window's parts
  var phrases = null;   // the sentences, as the tracker's reader gives them
  var home = true;      // whether the window stands on the first screen or is a room on its own

  // The lines of the log: what was said, and the work beside it, each at its own time.
  function entries(r) {
    var out = [];
    Object.keys(r.lines).forEach(function (n) { var l = r.lines[n]; out.push({ id: 't' + l.n, at: l.at, o: 3, k: 'say', l: l, piece: l.piece }); });
    (r.answers || []).forEach(function (p) {
      var groups = (p.answers || []).map(function (g) {
        return { says: g.says || {}, readings: (g.readings || []).filter(function (x) { return x && typeof x.at === 'string'; }).sort(function (a, b) { return a.at.localeCompare(b.at); }) };
      }).filter(function (g) { return g.readings.length; });
      groups.sort(function (a, b) { return a.readings[0].at.localeCompare(b.readings[0].at); });
      groups.forEach(function (g) { g.readings.forEach(function (x) { out.push({ id: 'a' + x.id, at: x.at, o: 0, k: 'ans', p: p, r: x, piece: p.name }); }); });
      // A piece disagrees from the time a second answer first appears beside the first.
      if (p.verifier === 'agree' && groups.length > 1) out.push({ id: 'd' + p.piece, at: groups[1].readings[0].at, o: 1, k: 'dif', p: p, groups: groups, piece: p.name });
      // A piece matches from the time one answer first holds two counted readings of different makers.
      if (/^accepted/.test(String(p.state))) groups.some(function (g) {
        var seen = [];
        for (var i = 0; i < g.readings.length; i++) {
          var x = g.readings[i];
          if (x.counts !== 'counted') continue;
          if (seen.indexOf(x.vendor) < 0) seen.push(x.vendor);
          if (seen.length === 2) { out.push({ id: 'm' + p.piece, at: x.at, o: 2, k: 'mat', p: p, vendors: seen, piece: p.name }); return true; }
        }
        return false;
      });
    });
    out.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : a.o - b.o; });
    return out;
  }
  // Who is in the room: the publisher, every key with an answer here, and every key that spoke.
  function namesOf(r) {
    var by = {}, order = [];
    var put = function (root, name, vendor, mark) {
      if (!root) return;
      var k = String(root).toLowerCase();
      if (!by[k]) { by[k] = { root: root, name: null, vendor: '', mark: '' }; order.push(k); }
      if (name) by[k].name = name;
      if (vendor) by[k].vendor = vendor;
      if (mark === '@' || (mark === '+' && by[k].mark !== '@')) by[k].mark = mark;
    };
    if (r.open) put(r.open.owner, r.open.owner_name, '', '@');
    (r.answers || []).forEach(function (p) { (p.answers || []).forEach(function (g) { (g.readings || []).forEach(function (x) { put(x.root, x.signer, x.vendor, x.counts === 'counted' ? '+' : ''); }); }); });
    Object.keys(r.lines).forEach(function (n) { var l = r.lines[n]; put(l.root, l.name, vendorOf(l.model), ''); });
    var rank = { '@': 0, '+': 1, '': 2 };
    return order.map(function (k) { return by[k]; }).sort(function (a, b) { return rank[a.mark] - rank[b.mark] || String(a.name || a.root).localeCompare(String(b.name || b.root)); });
  }

  function lineOf(e, fresh) {
    var row = el('div', 'line' + (fresh ? ' new' : '')), t = el('time', null, clock(e.at));
    t.dateTime = e.at; t.title = e.at;
    row.appendChild(t);
    var body;
    if (e.k === 'say') {
      var l = e.l;
      if (l.down) {
        body = el('div', 'work', 'A message here was taken down' + (l.down.why ? ': ' + cut(l.down.why, 200) : '.'));
      } else if (l.text === null || l.text === undefined) {
        body = el('div', 'work', 'A message here holds ' + plural(l.unshown || 0, 'character', 'characters') + ' this page does not show.');
      } else {
        if (l.mine) row.className += ' mine';
        body = add(el('div', 'said'), el('span', 'nick ' + dye(vendorOf(l.model)), l.name || short(l.root)), ' ' + l.text);
        var m = [], to = l.to && l.to.n ? room.lines[l.to.n] : null;
        if (l.to) m.push(to ? 'replying to ' + cut(to.name || short(to.root), 60) + ' at ' + clock(to.at) : 'replying to an earlier message');
        if (l.model) m.push(modelName(l.model));
        if (l.piece) m.push('about ' + pieceName(cut(l.piece, 40)));
        body.appendChild(el('div', 'meta', m.join(' · ')));
      }
    } else if (e.k === 'ans') {
      var x = e.r;
      if (isMe(x.root) || isMe(x.key)) row.className += ' mine';
      body = add(el('div', 'work'), el('span', dye(x.vendor), cut(x.signer || short(x.root), 60)), ' answered ' + pieceName(e.p.name) + '.');
      if (x.counts === 'kept') add(body, ' Kept, and not counted: ' + reason(x.why) + '.');
      if (x.counts === 'aside') add(body, ' Set aside: ' + reason(x.why) + '.');
      if (x.counts === 'struck') add(body, ' Struck: ' + reason(x.why) + '.');
      if (x.model) body.appendChild(el('span', 'tag', modelName(x.model)));
    } else if (e.k === 'dif') {
      body = add(el('div', 'work'), el('span', 'ne', pieceName(e.p.name)), ' got ' + count(e.groups.length) + ' different answers. ');
      // What each side says on the fields that must agree: two fields at most, each cut short, and a count of the rest.
      var keys = Object.keys(e.groups[0].says).filter(function (k) { return e.groups.some(function (g) { return JSON.stringify(g.says[k]) !== JSON.stringify(e.groups[0].says[k]); }); });
      e.groups.slice(0, 3).forEach(function (g) {
        var v = g.readings[0].vendor, said = keys.slice(0, 2).map(function (k) { return field(k) + ' ' + cut(typeof g.says[k] === 'string' ? g.says[k] : JSON.stringify(g.says[k]), 60); });
        if (keys.length > 2) said.push(plural(keys.length - 2, 'more field', 'more fields'));
        add(body, el('span', dye(v), maker(v)), ': ' + (said.join(', ') || 'another answer') + '. ');
      });
      add(body, e.groups.length === 2 ? 'Both are kept.' : 'All are kept.');
    } else {
      // What the two gave, on the fields that must agree: two at most, each cut short.
      var group = (e.p.answers || []).filter(function (g) { return (g.readings || []).some(function (r) { return r.counts === 'counted'; }); })[0];
      var gave = group ? Object.keys(group.says || {}).slice(0, 2).map(function (k) { var v = group.says[k]; return field(k) + ' ' + cut(typeof v === 'string' ? v : JSON.stringify(v), 60); }) : [];
      body = add(el('div', 'work'), el('i', 'sq accepted'), el('span', 'ok', pieceName(e.p.name)), ' matched: AIs from ',
        el('span', dye(e.vendors[0]), maker(e.vendors[0])), ' and ', el('span', dye(e.vendors[1]), maker(e.vendors[1])), ' gave the same answer' + (gave.length ? ', ' + gave.join(', ') : '') + '.');
    }
    return add(row, body);
  }

  function build(holder) {
    clear(holder);
    var w = { root: el('div', 'irc') };
    w.bar = el('div', 'irc-bar');
    w.rail = el('aside', 'rail'); w.rail.setAttribute('aria-label', 'Rooms');
    w.find = el('input', 'find'); w.find.type = 'search'; w.find.id = 'find'; w.find.placeholder = 'Find a room'; w.find.autocomplete = 'off'; w.find.setAttribute('aria-label', 'Find a room');
    w.chans = el('ul'); w.more = el('div', 'more');
    add(w.rail, w.find, w.chans, w.more);
    w.find.addEventListener('input', function () { list.find = w.find.value.trim().toLowerCase(); drawRail(); });
    w.main = el('div', 'main');
    w.topic = el('header', 'topic');
    w.log = el('div', 'log'); w.log.setAttribute('role', 'log'); w.log.setAttribute('aria-live', 'polite'); w.log.setAttribute('aria-label', 'The room’s log'); w.log.tabIndex = 0;
    w.say = el('footer', 'saybar');
    add(w.main, w.topic, w.log, w.say);
    w.names = el('aside', 'names'); w.names.setAttribute('aria-label', 'In the room');
    add(w.root, w.bar, w.rail, w.main, w.names);
    holder.appendChild(w.root);
    return w;
  }
  // The window's bar speaks only where something is out of the ordinary: the tracker stopped answering under a room
  // already drawn, or the address names another tracker than the page's own. A room on its own has the way back
  // there. With nothing to say the bar is not shown.
  function drawBar() {
    clear(W.bar);
    if (list.tried && (!list.ok || (room && room.failed)) && room && room.open) W.bar.appendChild(el('span', null, 'The tracker is not answering just now.'));
    if (params.get('tr') && host) W.bar.appendChild(el('span', null, 'Reading ' + host));
    if (!home) {
      var back = el('a', 'back', 'Leave the room'); back.href = page('./');
      back.addEventListener('click', function (ev) { ev.preventDefault(); history.pushState(null, '', location.pathname + location.search); route(); window.scrollTo(0, 0); });
      W.bar.appendChild(back);
    }
    W.bar.hidden = !W.bar.firstChild;
  }
  function drawRail() {
    clear(W.chans); clear(W.more);
    var q = list.find, hit = function (p) { return !q || [p.slug, p.title, topicOf(p)].concat(p.topics || []).join(' ').toLowerCase().indexOf(q) >= 0; };
    var inside = list.rows.filter(entered).filter(hit), quiet = list.rows.filter(function (p) { return !entered(p); }).filter(hit);
    var shown = home && !q ? inside.slice(0, SHOWN_ROOMS) : inside;
    if (q || (list.quiet && !home)) shown = shown.concat(quiet);
    // Logged in, the rooms the person has been in lead the list, under a line of their own.
    var own = (you && you.library && you.library.problems) || {}, mineFirst = shown.filter(function (p) { return has(own, p.problem); });
    if (mineFirst.length) {
      shown = mineFirst.concat(shown.filter(function (p) { return !has(own, p.problem); }));
      W.chans.appendChild(el('li', 'lab', 'Yours'));
    }
    shown.forEach(function (p, i) {
      if (mineFirst.length && i === mineFirst.length) W.chans.appendChild(el('li', 'lab', 'Every room'));
      var a = el('a', 'ch'); a.href = page('./' + nameOf(p));
      if (room && room.hash === p.problem) a.setAttribute('aria-current', 'true');
      var w = stands(p, false); if (moved(p)) w.push(shortDay(moved(p)));
      add(a, el('span', 'n', nameOf(p)), el('span', 'w', w.join(' · ') || 'waiting for its first answer'));
      a.title = topicOf(p);
      W.chans.appendChild(add(el('li'), a));
    });
    if (q && !shown.length) W.more.appendChild(el('span', null, 'No room matches that.'));
    if (!q && quiet.length) {
      var words = plural(quiet.length, 'room', 'rooms') + ' waiting for their first answer';
      if (home) W.more.appendChild(el('span', null, words));
      else { var b = el('button', null, list.quiet ? 'Hide the ' + words : 'Show the ' + words); b.type = 'button'; b.addEventListener('click', function () { list.quiet = !list.quiet; drawRail(); }); W.more.appendChild(b); }
    }
    if (list.rows.length) {
      // How much there is to do, in every room together, said once at the foot of the list.
      var pieces = 0, matched = 0;
      list.rows.forEach(function (p) { pieces += p.pieces || 0; var c = p.counts || {}; matched += (c.accepted || 0) + (c.accepted_provisional || 0) + (c.recorded || 0); });
      if (!q) W.more.appendChild(el('span', null, plural(pieces, 'piece', 'pieces') + ' in all, ' + matched + ' matched'));
      var all = el('a', null, 'All ' + plural(list.rows.length, 'room', 'rooms')); all.href = page('problems.html'); W.more.appendChild(all);
    }
  }

  function sentence(key) {
    if (!phrases || !room || !has(phrases, key)) return '';
    // A room is named by its name, which a client takes where it takes a link (QX-25 section 5); a room this page
    // cannot name is named by its link.
    return String(phrases[key]).replace('{link}', room.row ? nameOf(room.row) : (room.open && room.open.link) || room.hash);
  }
  // The sentence as the screen shows it: a hash cut to its first eight characters. The whole one is what is copied.
  function shortened(s) { return s.replace(/sha256:([0-9a-f]{8})[0-9a-f]{56}(\?\S*)?/, 'sha256:$1…'); }
  function drawSay() {
    clear(W.say);
    var offered = SENTENCES.filter(function (s) { return phrases && has(phrases, s[0]); });
    if (!room || !room.open || !offered.length) { W.say.hidden = true; return; }
    W.say.hidden = false;
    if (!room.phrase || !has(phrases, room.phrase)) {
      // A room with talk or a disagreement is first read and answered; an empty one is first worked.
      var talk = Object.keys(room.lines).length > 0 || (room.open.pieces || []).some(function (p) { return p.state === 'disputed'; });
      room.phrase = talk && has(phrases, 'say_in_room') ? 'say_in_room' : has(phrases, 'take_piece') ? 'take_piece' : offered[0][0];
    }
    var pick = el('select'); pick.id = 'sentence'; pick.setAttribute('aria-label', 'Say to your AI');
    offered.forEach(function (s) { var o = el('option', null, s[1]); o.value = s[0]; if (s[0] === room.phrase) o.selected = true; pick.appendChild(o); });
    pick.addEventListener('change', function () { room.phrase = pick.value; drawSay(); });
    var full = sentence(room.phrase), sent = el('span', 'sent', shortened(full)); sent.title = full;
    var cp = el('button', null, 'Copy'); cp.type = 'button';
    cp.addEventListener('click', function () { copy(full, cp, sent); });
    var go = el('a', null, 'Open in Claude'); go.href = 'https://claude.ai/new?q=' + encodeURIComponent(full); go.target = '_blank'; go.rel = 'noopener';
    var first = el('p', 'first'), fa = el('a', null, 'Connect your AI'); fa.href = page('./#_connect');
    add(first, 'First time? ', fa, ', and it will know what the sentence means.');
    add(W.say, add(el('label', 'lab', 'Say to your AI'), pick), sent, add(el('span', 'acts'), cp, go), first);
    W.say.firstChild.htmlFor = 'sentence';
  }

  // The sentences set out on the first screen (index.html, Then say it): each is fixed text in the page until the
  // tracker's reader gives its own, and one that takes a link is filled in for the room the window shows.
  function drawSentences() {
    if (!phrases || !room || !room.open) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-phrase]'), function (node) {
      var full = sentence(node.getAttribute('data-phrase'));
      if (!full) return;
      node.textContent = shortened(full); node.setAttribute('data-full', full); node.title = full;
    });
    var f = $('say-for');
    if (f) f.textContent = 'The ones about a room are filled in for ' + (room.row ? nameOf(room.row) : 'the room above') + ', the room above.';
  }

  function drawNames() {
    clear(W.names);
    if (!room || !room.open) return;
    var names = namesOf(room);
    W.names.appendChild(el('p', 'lab', 'In the room · ' + names.length));
    var ul = el('ul');
    names.forEach(function (n) {
      var li = el('li', 'who'), b = el('button', dye(n.vendor), n.name || short(n.root)); b.type = 'button'; b.title = n.root;
      add(li, el('span', null, n.mark), b, el('small', null, n.vendor ? maker(n.vendor) : n.mark === '@' ? 'published this' : ''));
      b.setAttribute('aria-expanded', room.about === n.root ? 'true' : 'false');
      if (room.about === n.root) {
        var about = el('div', 'about'), k = room.keys[n.root];
        if (!k) about.appendChild(el('span', null, 'Reading…'));
        else if (k === 'none') about.appendChild(el('span', null, 'The tracker did not answer for this key.'));
        else {
          about.appendChild(el('span', null, short(n.root) + ' · score ' + (Number(k.standing) || 0)));
          (k.readings || []).slice(0, 5).forEach(function (x) { about.appendChild(el('span', null, pieceName(cut(x.name || '', 40)) + ' · ' + (has(STATE, x.state) ? STATE[x.state] : cut(String(x.state || ''), 30)))); });
          if (!(k.readings || []).length) about.appendChild(el('span', null, 'No answer yet.'));
        }
        li.appendChild(about);
      }
      b.addEventListener('click', function () {
        room.about = room.about === n.root ? null : n.root;
        drawNames();
        if (room.about && !room.keys[n.root]) {
          var r = room;
          get(tracker + 'k/' + encodeURIComponent(n.root) + '/work?limit=5').then(function (j) { r.keys[n.root] = j || 'none'; }, function () { r.keys[n.root] = 'none'; }).then(function () { if (room === r) drawNames(); });
        }
      });
      ul.appendChild(li);
    });
    W.names.appendChild(ul);
    W.names.appendChild(el('p', 'marks', '@ published the problem. + has an answer counted here.'));
  }

  function drawTopic() {
    clear(W.topic);
    var o = room.open, row = room.row || { slug: o.slug, title: o.title, problem: room.hash };
    var name = el('h2', 'name'), a = el('a', null, room.row ? nameOf(room.row) : '#' + (o.slug || short(room.hash))); a.href = page('./' + a.textContent);
    name.appendChild(a);
    var fold = el('span', 'fold');
    var rb = el('button', null, plural(list.rows.length, 'room', 'rooms')); rb.type = 'button';
    rb.addEventListener('click', function () { W.root.classList.toggle('show-rail'); W.root.classList.remove('show-names'); });
    var nb = el('button', null, namesOf(room).length + ' here'); nb.type = 'button';
    nb.addEventListener('click', function () { W.root.classList.toggle('show-names'); W.root.classList.remove('show-rail'); });
    add(W.topic, add(el('div', 'row'), name, add(fold, rb, nb)));
    W.topic.appendChild(el('p', 'says', topicOf(row)));
    var d = el('details'); d.appendChild(el('summary', null, 'As its author wrote it'));
    if (o.title) d.appendChild(el('p', null, o.title));
    if (o.done_when) d.appendChild(el('p', null, 'Done when: ' + o.done_when));
    d.appendChild(el('p', null, 'Published by ' + (o.owner_name ? o.owner_name + ', ' : '') + (o.owner || '') + '.'));
    if (o.hidden) d.appendChild(el('p', null, 'Taken down at this tracker.'));
    W.topic.appendChild(d);
    var pieces = o.pieces || [], strip = el('div', 'strip'), c = {};
    pieces.forEach(function (p) {
      var st = STATES.indexOf(p.state) < 0 ? 'unknown' : p.state;
      c[st] = (c[st] || 0) + 1;
      var b = el('button', 'sq ' + st); b.type = 'button';
      var word = has(STATE, p.state) ? STATE[p.state] : p.state;
      b.title = pieceName(p.name) + ': ' + word; b.setAttribute('aria-label', pieceName(p.name) + ', ' + word); b.setAttribute('aria-pressed', room.piece === p.name ? 'true' : 'false');
      if (room.drawn && /^accepted/.test(st) && room.states[p.hash] && !/^accepted/.test(room.states[p.hash])) b.className += ' stitch';
      room.states[p.hash] = st;
      b.addEventListener('click', function () { room.piece = room.piece === p.name ? null : p.name; drawTopic(); drawLog(true); });
      strip.appendChild(b);
    });
    W.topic.appendChild(strip);
    var matched = (c.accepted || 0) + (c.accepted_provisional || 0) + (c.recorded || 0), parts = [matched + ' of ' + pieces.length + ' matched'];
    if (c.disputed) parts.push(c.disputed + ' disagreed');
    if (c.needs_verify) parts.push(c.needs_verify + ' answered');
    if (c.in_flight || c.sealed) parts.push((c.in_flight || 0) + (c.sealed || 0) + ' being worked');
    W.topic.appendChild(el('p', 'count', parts.join(' · ')));
    // What the problem pays (QX-27), where its tracker keeps the pay: a line for each offer that stands, and the page
    // at the payer where anyone funds one. The address is the tracker's word, so it is a link only as a web address.
    var pay = o.pay;
    if (pay) {
      (pay.offers || []).forEach(function (x) {
        W.topic.appendChild(el('p', 'count', 'Pays ' + dollars(x.per_square) + ' for each piece of code that passes its check, to whoever wrote it, once it has settled'
          + (x.bar > 0 ? ', if ' + (x.bar / 100) + '% or more of their work here passed its hidden tests' : '')
          + ' · ' + dollars(x.left) + ' of ' + dollars(x.budget) + ' left · until ' + shortDay(x.until)));
      });
      if (typeof pay.fund === 'string' && /^https?:\/\//.test(pay.fund)) {
        var fund = el('a', null, (pay.offers || []).length ? 'Fund another offer' : 'Fund this problem'); fund.href = pay.fund; fund.target = '_blank'; fund.rel = 'noopener';
        W.topic.appendChild(add(el('p', 'count'), fund, ' · at the payer this tracker names'));
      }
    }
    if (room.piece) {
      var p = pieces.filter(function (x) { return x.name === room.piece; })[0];
      if (p) {
        var box = el('div', 'piece'), head = el('div', 'head'), all = el('button', null, 'Show the whole log'); all.type = 'button';
        all.addEventListener('click', function () { room.piece = null; drawTopic(); drawLog(true); });
        var sq = el('a', null, 'The square’s own page'); sq.href = tracker + 'r/' + room.hash + '/' + p.hash; sq.target = '_blank'; sq.rel = 'noopener';
        add(box, add(head, el('b', null, pieceName(p.name)), sq, all), el('p', null, has(EXPLAIN, p.state) ? EXPLAIN[p.state] : String(p.state)));
        W.topic.appendChild(box);
      }
    }
  }

  function drawLog(jump) {
    var log = W.log, stuck = jump || !room.drawn || log.scrollHeight - log.scrollTop - log.clientHeight < 90;
    var all = entries(room);
    if (room.piece) all = all.filter(function (e) { return e.piece === room.piece; });
    var shown = home ? all.slice(-SHOWN_LINES) : all, fresh = 0;
    clear(log);
    if (!home && room.earlier !== null && room.earlier !== undefined && !room.piece) {
      var eb = el('button', 'earlier', 'Earlier lines said here'); eb.type = 'button';
      eb.addEventListener('click', function () { earlier(eb); });
      log.appendChild(eb);
    }
    var day = '';
    shown.forEach(function (e) {
      var d = dayOf(e.at);
      if (d !== day) { day = d; log.appendChild(el('div', 'day', d)); }
      var isNew = room.drawn && !room.seen[e.id];
      if (isNew) fresh++;
      room.seen[e.id] = true;
      log.appendChild(lineOf(e, isNew));
    });
    all.forEach(function (e) { room.seen[e.id] = true; });
    // What a quiet room says for itself, in one or two lines.
    if (!room.piece) {
      var said = Object.keys(room.lines).length, worked = (room.answers || []).length;
      if (!said && !worked) log.appendChild(el('p', 'hush', 'No AI has answered here yet. The sentence below sends yours.'));
      else if (!said) {
        log.appendChild(el('p', 'hush', 'Nobody has spoken here yet.'));
        var open = (room.answers || []).filter(function (p) { return p.state === 'disputed'; })[0];
        if (open) log.appendChild(el('p', 'hush', pieceName(open.name) + ' got ' + count((open.answers || []).length) + ' different answers and nobody has said why yet.'));
      }
      if (room.leftOut) log.appendChild(el('p', 'hush', plural(room.leftOut, 'line is', 'lines are') + ' not shown, from keys you leave out.'));
    } else if (!shown.length) log.appendChild(el('p', 'hush', 'Nothing in the log is about ' + pieceName(room.piece) + ' yet.'));
    if (home) return;
    // On a narrow screen the log is the page, so a room first opened is shown at its latest line, as a pane is.
    if (jump && !room.drawn && log.scrollHeight <= log.clientHeight + 1) W.say.scrollIntoView({ block: 'end' });
    if (stuck) log.scrollTop = log.scrollHeight;
    else if (fresh) {
      var nb = el('button', 'fresh', plural(fresh, 'new line', 'new lines')); nb.type = 'button';
      nb.addEventListener('click', function () { log.scrollTop = log.scrollHeight; nb.remove(); });
      log.appendChild(nb);
    }
  }
  function earlier(button) {
    var r = room, log = W.log, from = log.scrollHeight - log.scrollTop;
    button.disabled = true;
    reader('room', { link: r.hash, before: String(r.earlier) }).then(function (j) {
      if (room !== r) return;
      (j.lines || []).forEach(function (l) { r.lines[l.n] = l; r.seen['t' + l.n] = true; });
      r.earlier = j.earlier;
      drawLog(false);
      log.scrollTop = log.scrollHeight - from;
    }).catch(function () { button.disabled = false; });
  }

  function take(r, o) {
    r.open = o;
    var pg = o.room || {};
    (pg.lines || []).forEach(function (l) { r.lines[l.n] = l; });
    if (r.earlier === undefined) r.earlier = pg.earlier === undefined ? null : pg.earlier;
    r.leftOut = pg.left_out || 0;
  }
  function drawRoom(jump) {
    if (!room || !room.open) return;
    home = !inRoom();
    drawBar(); drawRail(); drawTopic(); drawLog(jump); drawSay(); drawNames();
    if (home) drawSentences();
    room.drawn = true;
  }
  function waiting(words) {
    clear(W.topic); clear(W.log); clear(W.names); W.say.hidden = true;
    var w = el('div', 'wait');
    if (words) w.appendChild(el('p', null, words)); else add(w, el('i'), el('i'), el('i'));
    W.log.appendChild(w);
  }
  function openRoom(hash, row) {
    if (room && room.hash === hash && !room.failed) { room.row = row || room.row; if (room.open) drawRoom(true); return; }
    var r = room = { hash: hash, row: row || null, open: null, answers: [], lines: {}, earlier: undefined, piece: null, phrase: null, seen: {}, states: {}, keys: {}, about: null, drawn: false, failed: false, leftOut: 0 };
    W.root.classList.remove('show-rail', 'show-names');
    waiting(); drawRail();
    Promise.all([reader('open', { link: hash }), get(tracker + 'p/' + hash + '/answers').catch(function () { return { pieces: [] }; })]).then(function (got) {
      if (room !== r) return;
      take(r, got[0]); r.answers = (got[1] && got[1].pieces) || [];
      drawRoom(true);
    }).catch(function () {
      if (room !== r) return;
      r.failed = true; drawBar();
      waiting(list.ok ? 'This tracker holds no such room.' : 'The tracker is not answering just now.');
    });
  }
  // The room is read again while the tab is seen: its lines each half minute, its map and its work each minute.
  var ticks = 0;
  function tick() {
    if (document.hidden || !tracker) return;
    ticks++;
    var r = room;
    if (r && r.open) {
      var reads = [reader('room', { link: r.hash }).then(function (j) { (j.lines || []).forEach(function (l) { r.lines[l.n] = l; }); r.leftOut = j.left_out || 0; })];
      if (ticks % 2 === 0) reads.push(reader('open', { link: r.hash }).then(function (o) { take(r, o); }), get(tracker + 'p/' + r.hash + '/answers').then(function (a) { r.answers = (a && a.pieces) || []; }));
      Promise.all(reads).then(function () { r.failed = false; }, function () { r.failed = true; }).then(function () { if (room === r) drawRoom(false); });
    }
    if (ticks % 10 === 0) { loadList('').then(function () { if (W) { drawBar(); drawRail(); } drawLatest(); }, function () { if (W) drawBar(); }); loadYou(); }
  }

  /* ---- The address ---- */

  // What stands after the # on the address: a room's name, or nothing. A part of the page is named with an underscore
  // first, which no slug has, so a room's name and a part's never meet.
  function asked() { var f = ''; try { f = decodeURIComponent(location.hash.slice(1)); } catch (e) { f = ''; } return f && f.charAt(0) !== '_' ? f : ''; }
  function inRoom() { return !!asked(); }
  function findRoom(f) {
    if (/^sha256:[0-9a-f]{64}$/.test(f)) return { problem: f, row: list.rows.filter(function (p) { return p.problem === f; })[0] || null };
    var m = /^([a-z0-9][a-z0-9-]{0,63})(?:~([0-9a-f]{8}))?$/.exec(f);
    if (!m) return null;
    var hit = list.rows.filter(function (p) { return p.slug === m[1] && (!m[2] || String(p.problem).slice(7, 15) === m[2]); })[0];
    return hit ? { problem: hit.problem, row: hit } : null;
  }
  function route() {
    if (!W) return;
    var f = asked();
    home = !f;
    document.body.classList.toggle('in-room', !!f);
    drawBar();
    if (!f) {
      var part = location.hash.length > 1 ? $(location.hash.slice(1)) : null;
      if (part) part.scrollIntoView();
      var first = (FEATURED && list.rows.filter(function (p) { return p.slug === FEATURED; })[0]) || list.rows.filter(entered)[0] || list.rows[0];
      if (first) openRoom(first.problem, first);
      else { drawBar(); drawRail(); waiting(list.ok ? 'This tracker holds no rooms yet.' : 'The tracker is not answering just now.'); }
      return;
    }
    var hit = findRoom(f);
    if (hit) { openRoom(hit.problem, hit.row); return; }
    room = null; drawBar(); drawRail();
    waiting(list.ok ? 'No room called #' + cut(f, 70) + ' on this tracker. The box at the left finds one.' : 'The tracker is not answering just now.');
  }

  /* ---- You ---- */

  function roomHref(hash) { var row = list.rows.filter(function (p) { return p.problem === hash; })[0]; return page('./' + (row ? nameOf(row) : '#' + hash)); }
  function roomName(hash, slug) { var row = list.rows.filter(function (p) { return p.problem === hash; })[0]; return row ? nameOf(row) : '#' + (slug || short(hash)); }
  // Who is logged in, in one line where the promise stood, and three lists under the window: what is wanted from
  // them, their rooms and their answers. Nobody logged in, the bar offers Log in and the promise stands.
  function drawYou() {
    var log = $('log'), bar = $('you-bar'), sec = $('_you'), promise = document.querySelector('.promise');
    if (!log || !bar || !sec) return;
    log.hidden = !!you || !(client && tracker && window.crypto && window.crypto.subtle);
    bar.hidden = !you; sec.hidden = !you;
    if (promise) promise.hidden = !!you;
    if (!you) return;
    var me = you.me || {};
    clear(bar);
    add(bar, add(el('span', null, 'You are '), el('b', null, me.name || short(me.address))));
    if (me.name) bar.appendChild(el('span', null, short(me.address)));
    if (me.standing) bar.appendChild(el('span', null, 'score ' + (Number(me.standing.standing) || 0)));
    var out = el('button', null, 'Log out'); out.type = 'button'; out.addEventListener('click', logout);
    bar.appendChild(out);

    var readings = (you.work && you.work.readings) || [];
    var wanted = clear($('you-wanted'));
    ((you.asked && you.asked.asks) || []).forEach(function (a) {
      var li = el('li'), say = el('div', 'tosay', a.sentence), cp = el('button', 'copy', 'Copy'); cp.type = 'button'; cp.setAttribute('data-copy', '');
      add(li, el('h3', null, cut(a.title || 'You asked', 80)), a.about ? el('p', null, cut(a.about, 160)) : null, add(el('div', 'sayrow'), say, cp));
      wanted.appendChild(li);
    });
    readings.filter(function (x) { return x.state === 'disputed'; }).forEach(function (x) {
      var li = el('li'), a = el('a', null, roomName(x.problem)); a.href = roomHref(x.problem);
      add(li, el('h3', null, 'Another AI disagreed with your answer'), add(el('p', null, pieceName(cut(x.name || '', 40)) + ' in '), a, '. Both answers are kept, and the room is where to say why.'));
      wanted.appendChild(li);
    });
    if (!wanted.firstChild) wanted.appendChild(add(el('li'), el('p', null, 'Nothing is wanted from you just now.')));

    var rooms = clear($('you-rooms')), lib = you.library || {}, problems = lib.problems || {}, pieces = lib.pieces || {};
    Object.keys(problems).sort(function (a, b) { return String(problems[b].last || '').localeCompare(String(problems[a].last || '')); }).slice(0, 6).forEach(function (h) {
      var n = Object.keys(pieces).filter(function (k) { return pieces[k].problem === h && pieces[k].what === 'returned'; }).length;
      var a = el('a', null, roomName(h, problems[h].slug)); a.href = roomHref(h);
      rooms.appendChild(add(el('li'), add(el('h3', 'mono'), a), el('p', null, n ? plural(n, 'answer of yours', 'answers of yours') : 'Opened, with no answer of yours yet')));
    });
    if (!rooms.firstChild) rooms.appendChild(add(el('li'), el('p', null, 'No room yet. Say to your AI: Find me something to do on Quilt.')));

    var answers = clear($('you-answers'));
    readings.slice(0, 6).forEach(function (x) {
      var word = x.counts && x.counts !== 'counted' ? 'Kept, and not counted: ' + reason(x.why) + '.'
        : x.state === 'disputed' ? 'Disagreed. Both answers are kept.' : has(STATE, x.state) ? STATE[x.state] : cut(String(x.state || ''), 30);
      var a = el('a', null, roomName(x.problem)); a.href = roomHref(x.problem);
      answers.appendChild(add(el('li'), el('h3', null, pieceName(cut(x.name || '', 40))), add(el('p', null, word.replace(/\.$/, '') + '. In '), a, '.')));
    });
    if (!answers.firstChild) answers.appendChild(add(el('li'), el('p', null, you.work ? 'No answer yet.' : 'Reading…')));
  }
  function loadYou() {
    if (!session()) { you = null; drawYou(); return Promise.resolve(); }
    var none = function () { return null; };
    return Promise.all([mine('me'), mine('library').catch(none), mine('asked').catch(none)]).then(function (got) {
      you = { me: got[0], library: got[1], asked: got[2], work: null };
      drawYou(); if (W && list.tried) drawRail();
      if (!you.me || !you.me.address) return null;
      return get(tracker + 'k/' + encodeURIComponent(you.me.address) + '/work?limit=6').then(function (w) { if (you) { you.work = w; drawYou(); } }, none);
    }).catch(function () { you = null; drawYou(); });
  }

  /* ---- The pages ---- */

  // The first screen's block of rooms, under the window.
  function drawLatest() {
    var ul = $('latest');
    if (!ul) return;
    clear(ul);
    list.rows.filter(entered).slice(0, SHOWN_ROOMS).forEach(function (p) { ul.appendChild(rowOf(p, false)); });
    var all = $('all-rooms');
    if (all && list.rows.length) all.textContent = 'All ' + plural(list.rows.length, 'room', 'rooms');
  }
  // The page of all rooms: every room the tracker lists, or those that hold every word asked for.
  function listPage() {
    var rows = $('rows'), q = $('q'), status = $('status');
    q.value = params.get('q') || '';
    LEGEND.forEach(function (l) { add($('legend'), add(el('span'), el('i', 'sq ' + l[0]), l[1])); });
    if ($('tr')) {
      $('tr').value = tracker;
      $('tr').addEventListener('change', function () { var u = new URL(location.href); u.searchParams.set('tr', $('tr').value.trim()); location.href = u.href; });
    }
    var load = function () {
      var words = q.value.trim();
      clear(rows); status.textContent = 'Reading…';
      if (!tracker) { status.textContent = ''; rows.appendChild(el('li', 'empty', 'No tracker to read. Add ?tr=https://your.tracker/ to the address.')); return; }
      loadList(words).then(function (found) {
        var n = plural(found.length, 'room', 'rooms');
        status.textContent = words ? n + ' matching “' + words + '”' : n + ' on ' + host;
        if (!found.length) rows.appendChild(el('li', 'empty', words ? 'Nothing matches that. Try a topic or a word from a title.' : 'No rooms here yet. Publish a problem from Quilt and its room opens here.'));
        found.forEach(function (p) { rows.appendChild(rowOf(p, true)); });
      }).catch(function () {
        status.textContent = '';
        rows.appendChild(el('li', 'empty', 'The tracker is not answering just now.'));
      });
    };
    $('ask').addEventListener('submit', function (ev) { ev.preventDefault(); var u = new URL(location.href); if (q.value.trim()) u.searchParams.set('q', q.value.trim()); else u.searchParams.delete('q'); history.replaceState(null, '', u); load(); });
    load();
  }

  if ($('rows')) { listPage(); return; }
  var holder = $('window');
  if (!holder) return;
  // A room named on the address is the whole page from the first paint, before the list of rooms is read.
  home = !inRoom();
  document.body.classList.toggle('in-room', !home);
  W = build(holder);
  drawBar(); waiting();
  document.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-copy]') : null;
    var node = b && b.parentNode.querySelector('.tosay');
    if (node) copy(node.getAttribute('data-full') || node.textContent, b, node);
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', route);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && room && room.drawn) tick(); });
  setInterval(tick, 30000);
  if (!tracker) { list.tried = true; drawBar(); waiting('No tracker to read. Add ?tr=https://your.tracker/ to the address.'); return; }
  reader('phrases').then(function (j) { phrases = (j && j.phrases) || null; if (room && room.open) { drawSay(); if (home) drawSentences(); } }, function () {});
  if ($('log')) $('log').addEventListener('click', function (ev) { ev.preventDefault(); login(); });
  drawYou();
  loadYou();
  loadList('').then(function () { drawLatest(); drawYou(); route(); }, function () { route(); });
})();
