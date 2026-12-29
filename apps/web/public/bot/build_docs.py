# Generates the Engganyo bot docs pages inside apps/web/public/bot/
# Run once: python build_docs.py   (output files are committed, not this script)
import os, html, json

class Tpl(str):
    def __mod__(self, a):
        if not isinstance(a, tuple): a=(a,)
        a=list(a)+[""]*(self.count("%s")-len(a))
        return str.__mod__(self, tuple(a))

HERE = os.path.dirname(os.path.abspath(__file__))

CSS = """
@font-face{font-family:"DotGothic16";src:url("fonts/DotGothic16-subset.woff2") format("woff2");font-display:swap}
@font-face{font-family:"VT323";src:url("fonts/VT323-subset.woff2") format("woff2");font-display:swap}
:root{
  color-scheme:dark;
  --bg:#050918; --grid:rgba(96,140,255,.09);
  --panel:#121C38; --panel2:#1B2650; --soft:#243257;
  --line:#2E4A8C; --hard:#0A0E1F;
  --gold:#E8A800; --gold2:#FBBF24; --cyan:#3DE0FF;
  --text:#F2F5FF; --muted:#A9B6D8; --blue:#8FB0FF; --cta:#1F62F0;
  --ok:#4ADE80; --danger:#FF6B81;
  --shadow:4px 4px 0 0 var(--hard); --shadow-sm:3px 3px 0 0 var(--hard);
}
*{box-sizing:border-box}
html{scroll-behavior:smooth;background:var(--bg)}
body{
  margin:0;color:var(--text);
  background-color:var(--bg);
  background-image:
    linear-gradient(var(--grid) 1px,transparent 1px),
    linear-gradient(90deg,var(--grid) 1px,transparent 1px);
  background-size:28px 28px;
  font:17px/1.7 "DotGothic16",ui-monospace,SFMono-Regular,Menlo,monospace;
  letter-spacing:.01em;
  overflow-x:clip;
}
a{color:var(--blue);text-decoration:none}
a:hover{color:var(--cyan)}
img{max-width:100%;height:auto}
::selection{background:var(--cta);color:#fff}
:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
/* ---------- top bar ---------- */
.topbar{
  position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:14px;
  min-height:60px;padding:8px 16px;background:rgba(5,9,24,.97);
  border-bottom:2px solid var(--line);
}
.topbar .logo{display:flex;align-items:center;gap:10px;font-family:"VT323",ui-monospace,monospace;
  font-size:24px;color:var(--text);line-height:1}
.topbar .logo img{width:30px;height:30px}
.topbar .logo b{color:var(--gold);font-weight:400}
.topbar .crumb{color:var(--muted);font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.topbar .spacer{flex:1}
.btn-docs,.btn-bot{
  display:inline-flex;align-items:center;gap:7px;padding:9px 14px;
  font-size:15px;line-height:1;white-space:nowrap;border:1px solid var(--line);
  box-shadow:var(--shadow-sm);transition:transform .05s,box-shadow .05s,background-color .15s;
}
.btn-docs{color:var(--text);background:var(--panel2)}
.btn-docs:hover{background:var(--soft);color:var(--text)}
.btn-bot{background:var(--cta);color:#fff}
.btn-bot:hover{background:#3D74F5;color:#fff}
.btn-docs:active,.btn-bot:active{transform:translate(2px,2px);box-shadow:1px 1px 0 0 var(--hard)}
.btn-bot svg{width:15px;height:15px}
#navToggle{display:none;background:var(--panel2);border:1px solid var(--line);
  box-shadow:var(--shadow-sm);color:var(--text);width:42px;height:42px;cursor:pointer;
  align-items:center;justify-content:center;flex-shrink:0}
#navToggle:active{transform:translate(2px,2px);box-shadow:1px 1px 0 0 var(--hard)}
#navToggle svg{width:20px;height:20px}
/* ---------- layout ---------- */
.layout{display:flex;max-width:1440px;margin:0 auto}
/* ---------- sidebar ---------- */
.sidebar{
  width:290px;flex-shrink:0;position:sticky;top:60px;align-self:flex-start;
  height:calc(100vh - 60px);overflow-y:auto;padding:18px 14px 40px;
  border-right:2px solid var(--line);background:rgba(18,28,56,.4);
}
.navsearch{width:100%;padding:10px 12px;border:1px solid var(--line);
  background:var(--panel);color:var(--text);font:inherit;font-size:15px;margin-bottom:16px;outline:none}
.navsearch:focus{border-color:var(--gold)}
.navsearch::placeholder{color:var(--muted)}
.navgroup{margin-bottom:22px}
.navgroup>h4{
  margin:0 0 8px;padding:0 8px;font-family:"VT323",ui-monospace,monospace;font-size:16px;
  letter-spacing:.14em;text-transform:uppercase;color:var(--gold);font-weight:400;
}
.navlink{
  display:flex;align-items:center;gap:10px;padding:9px 10px;margin-bottom:3px;
  color:var(--muted);font-size:16px;border:1px solid transparent;
}
.navlink svg{width:17px;height:17px;flex-shrink:0;opacity:.8}
.navlink:hover{background:var(--panel2);border-color:var(--line);color:var(--text)}
.navlink.active{background:var(--panel2);border-color:var(--gold);color:var(--gold);box-shadow:var(--shadow-sm)}
.navlink.active svg{opacity:1}
/* ---------- content ---------- */
.content{flex:1;min-width:0;padding:36px 46px 90px;max-width:920px}
h1{font-family:"VT323",ui-monospace,monospace;font-weight:400;font-size:44px;line-height:1.1;
  margin:0 0 12px;letter-spacing:.02em}
h1 .hicon{display:inline-flex;width:44px;height:44px;vertical-align:-9px;margin-right:14px;
  background:var(--gold);border:1px solid var(--hard);box-shadow:var(--shadow-sm);
  align-items:center;justify-content:center}
h1 .hicon svg{width:24px;height:24px;stroke:#1a1200}
.lede{font-size:19px;color:var(--muted);margin:0 0 28px;line-height:1.6}
h2{font-family:"VT323",ui-monospace,monospace;font-weight:400;font-size:31px;margin:48px 0 14px;
  padding-top:14px;border-top:2px solid var(--line);color:var(--gold2)}
h2:first-of-type{border-top:0;padding-top:0}
h3{font-size:19px;margin:28px 0 10px;color:var(--text)}
p{margin:0 0 16px}
ul,ol{margin:0 0 18px;padding-left:24px}
li{margin-bottom:7px}
code{background:var(--soft);border:1px solid var(--line);padding:2px 8px;
  font-family:"VT323",ui-monospace,monospace;font-size:17px;color:var(--gold2)}
strong{color:var(--text)}
kbd{background:var(--panel2);border:1px solid var(--line);border-bottom-width:3px;
  padding:1px 8px;font-family:"VT323",ui-monospace,monospace;font-size:16px}
/* feature cards */
.cardgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px;margin:24px 0}
.fcard{display:block;background:var(--panel);border:1px solid var(--line);
  padding:18px;box-shadow:var(--shadow-sm);transition:background-color .15s,border-color .15s}
.fcard:hover{border-color:var(--gold);background:var(--panel2);text-decoration:none}
.fcard .fi{width:36px;height:36px;background:var(--panel2);border:1px solid var(--line);
  display:flex;align-items:center;justify-content:center;margin-bottom:12px}
.fcard .fi svg{width:19px;height:19px;stroke:var(--gold)}
.fcard h3{margin:0 0 6px;font-size:17px;color:var(--text)}
.fcard p{margin:0;font-size:14.5px;color:var(--muted);line-height:1.55}
/* callouts */
.note,.tip,.warn{padding:14px 16px;margin:22px 0;font-size:16px;
  display:flex;gap:12px;align-items:flex-start;border:1px solid var(--line);
  border-left-width:4px;box-shadow:var(--shadow-sm)}
.note{background:var(--panel);border-left-color:var(--blue)}
.tip{background:var(--panel);border-left-color:var(--ok)}
.warn{background:var(--panel);border-left-color:var(--gold)}
.note svg,.tip svg,.warn svg{width:19px;height:19px;flex-shrink:0;margin-top:3px}
.note svg{stroke:var(--blue)} .tip svg{stroke:var(--ok)} .warn svg{stroke:var(--gold)}
/* screenshots */
.shot{margin:28px 0;text-align:center}
.shot img{border:1px solid var(--line);max-width:400px;width:100%;box-shadow:var(--shadow)}
.shot.wide img{max-width:640px}
.shot figcaption{margin-top:12px;font-size:15px;color:var(--muted)}
/* steps */
.steps{counter-reset:st;list-style:none;padding:0;margin:24px 0}
.steps>li{counter-increment:st;position:relative;padding:0 0 22px 50px;margin:0}
.steps>li::before{content:counter(st);position:absolute;left:0;top:0;width:32px;height:32px;
  background:var(--panel2);border:1px solid var(--gold);color:var(--gold);
  font-family:"VT323",ui-monospace,monospace;font-size:20px;box-shadow:var(--shadow-sm);
  display:flex;align-items:center;justify-content:center}
.steps>li:not(:last-child)::after{content:"";position:absolute;left:16px;top:36px;bottom:6px;width:2px;background:var(--line)}
/* tables */
.twrap{overflow-x:auto;margin:20px 0;border:1px solid var(--line);box-shadow:var(--shadow-sm)}
table{border-collapse:collapse;width:100%;font-size:15.5px;min-width:520px;background:var(--panel)}
th,td{text-align:left;padding:11px 14px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
th{color:var(--gold);font-weight:400;font-family:"VT323",ui-monospace,monospace;
  font-size:17px;letter-spacing:.08em;text-transform:uppercase;background:var(--panel2)}
td code{white-space:nowrap}
/* page footer nav */
.pager{display:flex;gap:14px;margin-top:56px;padding-top:26px;border-top:2px solid var(--line)}
.pager a{flex:1;border:1px solid var(--line);padding:14px 16px;color:var(--muted);
  font-size:15px;max-width:49%;background:var(--panel);box-shadow:var(--shadow-sm)}
.pager a:hover{border-color:var(--gold);background:var(--panel2);color:var(--text);text-decoration:none}
.pager .next{text-align:right;margin-left:auto}
.pager .plabel{display:block;font-family:"VT323",ui-monospace,monospace;font-size:15px;
  text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}
.pager .ptitle{color:var(--text);font-size:16px}
.pager a:hover .ptitle{color:var(--gold)}
.footer{margin-top:34px;font-size:14px;color:var(--muted)}
/* ---------- mobile ---------- */
#scrim{display:none}
@media (max-width:1024px){
  .content{padding:28px 22px 80px}
  .sidebar{position:fixed;left:0;top:60px;bottom:0;z-index:60;background:var(--bg);
    border-right:2px solid var(--line);
    transform:translateX(-100%);transition:transform .25s ease;width:300px;max-width:85vw}
  body.nav-open .sidebar{transform:none}
  body.nav-open #scrim{display:block;position:fixed;inset:0;top:60px;z-index:55;background:rgba(0,0,0,.6)}
  #navToggle{display:flex}
  .topbar .crumb{display:none}
}
@media (max-width:640px){
  h1{font-size:34px}
  h1 .hicon{width:36px;height:36px;vertical-align:-7px}
  h2{font-size:26px}
  .lede{font-size:16.5px}
  .content{padding:22px 14px 70px}
  .btn-docs{display:none}
  .btn-bot{padding:9px 11px;font-size:14px}
  .pager{flex-direction:column}
  .pager a{max-width:100%}
  table{min-width:480px;font-size:14.5px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto}}
"""

JS = """
(function(){
  var t=document.getElementById('navToggle'),s=document.getElementById('scrim');
  if(t){t.addEventListener('click',function(){document.body.classList.toggle('nav-open')});}
  if(s){s.addEventListener('click',function(){document.body.classList.remove('nav-open')});}
  var q=document.getElementById('navSearch');
  if(q){q.addEventListener('input',function(){
    var v=q.value.toLowerCase();
    document.querySelectorAll('.navlink').forEach(function(a){
      a.style.display=a.textContent.toLowerCase().indexOf(v)>-1?'':'none';
    });
    document.querySelectorAll('.navgroup').forEach(function(g){
      var any=[].some.call(g.querySelectorAll('.navlink'),function(a){return a.style.display!=='none'});
      g.style.display=any?'':'none';
    });
  });}
})();
"""

# inline SVG icon set (stroke style, lucide-like)
ICONS = {
"home":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
"rocket":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>',
"book":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
"sliders":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2.2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="2.2" fill="currentColor" stroke="none"/><circle cx="7" cy="18" r="2.2" fill="currentColor" stroke="none"/></svg>',
"door":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4h6v16h-6"/><path d="M3 12h10"/><path d="m10 8 4 4-4 4"/></svg>',
"shield":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
"wave":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 12c-1.5-1.5-3 0-3 2s1.5 3.5 3 3.5c2.5 0 3-5.5 5.5-5.5S15 9 15 7s-1.5-3.5-3-3.5"/><path d="M14 14.5c1 2.5 3.5 2.5 4.5 0 1-2.6-.5-4.5-2-4.5"/></svg>',
"ban":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.5 5.5l13 13"/></svg>',
"filter":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v5l-4 2v-7L3 5z"/></svg>',
"gavel":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 13-8.5 8.5a2.1 2.1 0 0 1-3-3L11 10"/><path d="m16 16 6-6"/><path d="m8 8 6-6"/><path d="m9 7 8 8"/><path d="m21 11-8-8"/></svg>',
"mega":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 13v-2z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>',
"trophy":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v6a5 5 0 0 1-10 0V4z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/></svg>',
"users":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
"bot":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M8 4h8"/><circle cx="9" cy="14" r="1" fill="currentColor"/><circle cx="15" cy="14" r="1" fill="currentColor"/></svg>',
"link":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
"help":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .3c0 1.7-2.5 2-2.5 3.7"/><circle cx="12" cy="17" r=".5" fill="currentColor"/></svg>',
"menu":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
"ext":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="m10 14 11-11"/></svg>',
"info":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M12 12v4"/></svg>',
"bulb":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.8.7 1 1.5 1 2.5h6c0-1 .2-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg>',
"alert":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4M12 17.5h.01"/></svg>',
"check":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5.5 5.5L20 6.5"/></svg>',
"send":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4 20-7z"/><path d="M22 2 11 13"/></svg>',
"globe":'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/></svg>',
}

# navigation: (group, [(slug,title,icon)])
NAV = [
 ("Start here", [
   ("index","Overview","home"),
   ("start","Getting Started","rocket"),
   ("guide","Bot Menu & Guide","book"),
 ]),
 ("Group tools", [
   ("settings","Group Settings","sliders"),
   ("portal","Portal (Verified Entry)","door"),
   ("verify","Join & Captcha","check"),
   ("greetings","Welcome & Goodbye","wave"),
   ("antispam","Anti-Spam & Flood","shield"),
   ("filters","Filters & Rules","filter"),
   ("moderation","Moderation & Cleanup","gavel"),
   ("announce","Announce & Tag","mega"),
   ("contest","Invite Contest","trophy"),
 ]),
 ("Your account & bots", [
   ("staff","Roles & Staff","users"),
   ("mybots","My Bots (Clones)","bot"),
   ("linking","Link engganyo.com","link"),
 ]),
 ("Help", [
   ("faq","FAQ & Commands","help"),
 ]),
]

def nav_html(active):
    out=['<nav class="sidebar" id="sidebar">',
         '<input id="navSearch" class="navsearch" type="search" placeholder="Filter pages..." aria-label="Filter documentation pages">']
    for gname, items in NAV:
        out.append('<div class="navgroup"><h4>%s</h4>' % html.escape(gname))
        for slug,title,ic in items:
            cls='navlink active' if slug==active else 'navlink'
            href='/bot/' if slug=='index' else '/bot/'+slug
            out.append('<a class="%s" href="%s">%s<span>%s</span></a>' % (cls, href, ICONS[ic], html.escape(title)))
        out.append('</div>')
    out.append('</nav>')
    return "".join(out)

def pager(active):
    flat=[it for _,its in NAV for it in its]
    i=[k for k,(s,_,_) in enumerate(flat) if s==active][0]
    prev=flat[i-1] if i>0 else None
    nex=flat[i+1] if i<len(flat)-1 else None
    out=['<div class="pager">']
    if prev: out.append('<a href="%s"><span class="plabel">&larr; Previous</span><span class="ptitle">%s</span></a>' % (('/bot/' if prev[0]=='index' else '/bot/'+prev[0]), html.escape(prev[1])))
    if nex: out.append('<a class="next" href="%s"><span class="plabel">Next &rarr;</span><span class="ptitle">%s</span></a>' % (('/bot/' if nex[0]=='index' else '/bot/'+nex[0]), html.escape(nex[1])))
    out.append('</div>')
    return "".join(out)

def page_schema(active, title, desc):
    canon = "https://engganyo.com/bot" if active == "index" else "https://engganyo.com/bot/" + active
    if active == "index":
        return {
            "@context": "https://schema.org",
            "@graph": [
                {"@type": "CollectionPage",
                 "@id": "https://engganyo.com/bot#collection",
                 "name": "Engganyo Bot Docs",
                 "description": desc,
                 "url": canon,
                 "isPartOf": {"@id": "https://engganyo.com/#website"},
                 "mainEntity": {"@type": "ItemList", "itemListElement": [
                     {"@type": "ListItem", "position": i, "name": t,
                      "url": "https://engganyo.com/bot" if s == "index" else "https://engganyo.com/bot/" + s}
                     for i, (s, t, _) in enumerate((it for _, its in NAV for it in its), 1)]}},
                {"@type": "BreadcrumbList",
                 "itemListElement": [
                     {"@type": "ListItem", "position": 1, "name": "Home",
                      "item": "https://engganyo.com/"},
                     {"@type": "ListItem", "position": 2, "name": "Bot Docs",
                      "item": "https://engganyo.com/bot"}]},
            ],
        }
    return {
        "@context": "https://schema.org",
        "@graph": [
            {"@type": "TechArticle",
             "headline": title,
             "description": desc,
             "url": canon,
             "inLanguage": "en",
             "isPartOf": {"@id": "https://engganyo.com/bot"},
             "publisher": {"@type": "Organization", "name": "Engganyo",
                           "url": "https://engganyo.com"}},
            {"@type": "BreadcrumbList",
             "itemListElement": [
                 {"@type": "ListItem", "position": 1, "name": "Bot Docs",
                  "item": "https://engganyo.com/bot"},
                 {"@type": "ListItem", "position": 2, "name": title, "item": canon}]},
        ],
    }


def page(active, title, icon, body, desc):
    canon = "https://engganyo.com/bot" if active == "index" else "https://engganyo.com/bot/" + active
    return Tpl("""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s | Engganyo Bot Docs</title>
<meta name="description" content="%s">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#050918">
<meta name="color-scheme" content="dark">
<link rel="preload" href="/bot/assets/fonts/DotGothic16-subset.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/bot/assets/fonts/VT323-subset.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/bot/assets/docs.css">
<link rel="canonical" href="%s">
<script type="application/ld+json">%s</script>
</head>
<body>
<header class="topbar">
  <button id="navToggle" aria-label="Open documentation menu">%s</button>
  <a class="logo" href="/bot/"><img src="/brand/logo-badge-256.png" alt="Engganyo logo"><span>Engganyo <b>Bot Docs</b></span></a>
  <span class="crumb">/ %s</span>
  <span class="spacer"></span>
  <a class="btn-docs" href="https://engganyo.com">engganyo.com</a>
  <a class="btn-bot" href="https://t.me/EngganyoBot" target="_blank" rel="noopener">%s Open the bot</a>
</header>
<div id="scrim"></div>
<div class="layout">
%s
<main class="content">
%s
%s
<p class="footer">Engganyo Bot Docs. Need a human? Tap Support inside <a href="https://t.me/EngganyoBot">@EngganyoBot</a>.</p>
</main>
</div>
<script src="/bot/assets/docs.js"></script>
</body>
</html>""") % (html.escape(title), html.escape(desc), canon,
             json.dumps(page_schema(active, title, desc), separators=(",", ":")),
             ICONS["menu"], html.escape(title),
             ICONS["ext"], nav_html(active), body, pager(active))

def fig(src, cap, wide=False):
    return '<figure class="shot%s"><img src="/bot/shots/%s" alt="%s" loading="lazy"><figcaption>%s</figcaption></figure>' % (
        " wide" if wide else "", src, html.escape(cap), cap)

def note(txt, kind="note"):
    ic={"note":"info","tip":"bulb","warn":"alert"}[kind]
    return '<div class="%s">%s<div>%s</div></div>' % (kind, ICONS[ic], txt)

def fcard(href, icon, title, txt):
    return '<a class="fcard" href="%s"><span class="fi">%s</span><h3>%s</h3><p>%s</p></a>' % (href, ICONS[icon], html.escape(title), txt)

PAGES = {}

# ------------------------------------------------------------------ index
PAGES["index"] = ("Overview","home", Tpl("""
<h1><span class="hicon">%s</span>Engganyo Bot, explained simply</h1>
<p class="lede">Engganyo is a Telegram bot that protects your groups and channels, welcomes new members, fights spam and runs invite contests. These docs walk you through every button, one page at a time.</p>
%s
<div class="cardgrid">
%s%s%s%s%s%s%s%s%s
</div>
<h2>What the bot actually does</h2>
<ul>
<li><strong>Watches the door.</strong> New members can be asked to pass a quick captcha or enter through a one-time portal link before they can write.</li>
<li><strong>Keeps the chat clean.</strong> Blocks unwanted links, forwards, media, bad words, long floods and messages in scripts you do not want.</li>
<li><strong>Talks for you.</strong> Greets every new member, says goodbye, posts on a schedule and can tag the whole group at once.</li>
<li><strong>Grows the group.</strong> Runs invite contests that rank members by how many people they bring in.</li>
<li><strong>Works under your name.</strong> With My Bots you can run your own branded copy of Engganyo powered by your own bot token.</li>
</ul>
<h2>How these docs are organized</h2>
<p>Start with <a href="/bot/start">Getting Started</a> if the bot is new to you. After that, <a href="/bot/settings">Group Settings</a> explains the control panel, and each following page covers one menu in depth. The sidebar on the left (or the menu button on mobile) always shows where you are.</p>
%s
""") % (ICONS["home"],
  note("Everything here is free to try. Open <a href=\"https://t.me/EngganyoBot\">@EngganyoBot</a> in Telegram, press <strong>Start</strong>, and you can follow every step live.","tip"),
  fcard("/bot/start","rocket","Getting Started","From /start to a protected group in about two minutes."),
  fcard("/bot/guide","book","Bot Menu & Guide","What every button on the home keyboard does."),
  fcard("/bot/settings","sliders","Group Settings","The control panel: every switch, explained."),
  fcard("/bot/portal","door","Portal","Verified entry with one-time links."),
  fcard("/bot/verify","check","Join & Captcha","Make new members prove they are human."),
  fcard("/bot/antispam","shield","Anti-Spam","Block links, forwards, media and floods."),
  fcard("/bot/contest","trophy","Invite Contest","Reward members who grow your group."),
  fcard("/bot/mybots","bot","My Bots","Your own branded copy of the bot."),
  fcard("/bot/faq","help","FAQ & Commands","Every command and common problems."),
  ""),
"Documentation for the Engganyo Telegram bot: setup, group protection, portal verification, welcome messages, anti-spam, invite contests and custom bots."),

# ------------------------------------------------------------------ getting started
PAGES["start"] = ("Getting Started","rocket", Tpl("""
<h1><span class="hicon">%s</span>Getting Started</h1>
<p class="lede">From first contact to a protected group in about two minutes. You only need a Telegram group where you are an admin.</p>
<h2>1. Start the bot</h2>
<ol class="steps">
<li>Open <a href="https://t.me/EngganyoBot" target="_blank" rel="noopener">@EngganyoBot</a> in Telegram and press <strong>Start</strong> (or send <code>/start</code>).</li>
<li>The bot greets you and shows the <strong>main menu</strong>, a row of buttons under the message box. This menu is your home base.</li>
</ol>
%s
<h2>2. Add the bot to your group</h2>
<ol class="steps">
<li>Tap <strong>🚀 Add Me to a Group</strong>. The bot gives you an invite link.</li>
<li>Pick your group. The bot joins and asks for <strong>admin rights</strong>. Grant them: without admin rights the bot cannot delete spam, approve members or greet anyone.</li>
<li>Come back to the bot chat and tap <strong>🏘 My Communities</strong>.</li>
</ol>
%s
%s
<h2>3. Open your group's settings</h2>
<p><strong>My Communities</strong> lists every group and channel where you are an admin and the bot is present. Tap your group's name to open its <strong>control panel</strong>.</p>
%s
<p>From here every feature is one tap away. The next pages explain each button, or jump straight to the most popular ones: <a href="/bot/portal">Portal</a>, <a href="/bot/verify">Join &amp; Captcha</a>, <a href="/bot/greetings">Welcome messages</a> and <a href="/bot/antispam">Anti-Spam</a>.</p>
%s
""") % (ICONS["rocket"],
  fig("01-main-menu.png","The main menu: everything starts from these buttons."),
  fig("18-addme.png","Tap Add Me to a Group, pick your group, and the bot joins as admin."),
  note("If your group does not appear in My Communities, make sure the bot is still a member <em>and</em> an admin there, then tap My Communities again.","warn"),
  fig("05-my-communities.png","My Communities lists your groups and channels. Tap one to open its settings."),
  note("Everything is configured inside the bot chat, never inside the group itself. Your members only see the results.","tip")),
"Set up the Engganyo Telegram bot: start it, add it to your group as admin, and open the group control panel."),

# ------------------------------------------------------------------ guide menu
PAGES["guide"] = ("Bot Menu & Guide","book", Tpl("""
<h1><span class="hicon">%s</span>The Bot Menu & Built-in Guide</h1>
<p class="lede">The keyboard under the message box is the bot's main menu. Here is what every button does.</p>
<h2>Home buttons</h2>
<div class="twrap"><table>
<tr><th>Button</th><th>What it does</th></tr>
<tr><td><strong>🚀 Add Me to a Group</strong></td><td>Gives you the invite link to put the bot into one of your groups as admin.</td></tr>
<tr><td><strong>🏘 My Communities</strong></td><td>Lists your groups and channels where the bot is installed. Tap one to manage it.</td></tr>
<tr><td><strong>📖 Guide</strong></td><td>Opens the built-in tutorial: getting started, staff chat, roles, and how to make your own bot.</td></tr>
<tr><td><strong>👤 My Profile</strong></td><td>Shows your name, Telegram ID and username as the bot sees you.</td></tr>
<tr><td><strong>🌐 Language</strong></td><td>Switches the bot's language. Entries marked -EN are not translated yet and fall back to English.</td></tr>
<tr><td><strong>💬 Support</strong></td><td>Links to the Engganyo support team on the website and in Telegram.</td></tr>
<tr><td><strong>🤖 My Bots</strong></td><td>Your own branded bots running on Engganyo. See <a href="/bot/mybots">My Bots</a>.</td></tr>
<tr><td><strong>🤩 Join Us</strong></td><td>Promo card for engganyo.com with live platform stats.</td></tr>
</table></div>
%s
<h2>The Guide menu</h2>
<p>Tap <strong>📖 Guide</strong> and you get four lessons plus navigation:</p>
<div class="twrap"><table>
<tr><th>Page</th><th>What it teaches</th></tr>
<tr><td><strong>Getting Started</strong></td><td>The short version of adding the bot and opening settings.</td></tr>
<tr><td><strong>Staff Chat</strong></td><td>How to set up a private staff room where admins coordinate. See <a href="/bot/staff">Roles &amp; Staff</a>.</td></tr>
<tr><td><strong>Roles</strong></td><td>Every staff level: Founder, Co-Founder, Admin, Moderator, Chat Cleaner, Muter, Helper.</td></tr>
<tr><td><strong>Make Your Own Bot</strong></td><td>How to run a branded clone through @BotFather. See <a href="/bot/mybots">My Bots</a>.</td></tr>
</table></div>
%s
%s
<h2>Language picker</h2>
<p>The <strong>🌐 Language</strong> button shows every language the bot speaks. Languages without an -EN mark are fully translated; the rest fall back to English for untranslated parts.</p>
%s
<h2>Support</h2>
<p>The <strong>💬 Support</strong> screen gives you two direct links: the support page on engganyo.com and a live Telegram chat with the team.</p>
%s
%s
""") % (ICONS["book"],
  fig("01-main-menu.png","The main menu keyboard stays under the message box."),
  fig("02-guide.png","The Guide menu: four built-in lessons."),
  fig("03-staff-chat.png","A Guide page explains itself right inside the chat."),
  fig("17-language.png","Pick a language. -EN means not translated yet."),
  fig("16-support.png","Support: one tap to the team."),
  note("Tap <strong>❌ Close</strong> on any keyboard to hide it. Send <code>/start</code> anytime to bring the main menu back.","tip")),
"A tour of every button in the Engganyo bot main menu: Guide, My Communities, My Profile, Language, Support, My Bots and Join Us."),

# ------------------------------------------------------------------ group settings
PAGES["settings"] = ("Group Settings","sliders", Tpl("""
<h1><span class="hicon">%s</span>Group Settings: the control panel</h1>
<p class="lede">Tap your group in <strong>🏘 My Communities</strong> and the control panel opens. This is where every feature lives.</p>
%s
<h2>How the panel works</h2>
<ul>
<li><strong>One tap = one menu.</strong> Every button opens a focused screen with a short explanation, the current state (🟢 on / ⚪ off) and its options.</li>
<li><strong>Toggle switches.</strong> Buttons like <code>🟢 On</code> flip a feature on and off instantly. No saving needed.</li>
<li><strong>Back / Main Menu / Close.</strong> <code>⬅️ Back</code> returns to the panel, <code>🏠 Main Menu</code> exits to the bot home, <code>❌ Close</code> hides the keyboard.</li>
<li><strong>Per-group.</strong> Everything you set applies only to the group you picked. Other groups keep their own settings.</li>
</ul>
<h2>Page 1: the main grid</h2>
<div class="twrap"><table>
<tr><th>Button</th><th>Feature</th><th>Docs</th></tr>
<tr><td>🐕 Verify</td><td>Captcha and join approval for new members</td><td><a href="/bot/verify">Join &amp; Captcha</a></td></tr>
<tr><td>🚪 Portal</td><td>Verified entry through one-time links</td><td><a href="/bot/portal">Portal</a></td></tr>
<tr><td>🎫 Require</td><td>Obligations: members must join a channel or complete an action first</td><td><a href="/bot/filters">Filters &amp; Rules</a></td></tr>
<tr><td>🎟 Entries</td><td>Join, leave and multi-join blocking</td><td><a href="/bot/moderation">Moderation</a></td></tr>
<tr><td>👋 Greeting</td><td>Welcome message for new members</td><td><a href="/bot/greetings">Greetings</a></td></tr>
<tr><td>👋 Goodbye</td><td>Farewell message when someone leaves</td><td><a href="/bot/greetings">Greetings</a></td></tr>
<tr><td>🔔 Tag All</td><td>Mention the whole group at once</td><td><a href="/bot/announce">Announce &amp; Tag</a></td></tr>
<tr><td>@ Mentions</td><td>Admin-on-duty ping: members can reach staff with @admin</td><td><a href="/bot/announce">Announce &amp; Tag</a></td></tr>
<tr><td>🏆 Contest</td><td>Invite contest with rankings</td><td><a href="/bot/contest">Invite Contest</a></td></tr>
<tr><td>🔗 Link</td><td>Post and manage your group's invite link</td><td><a href="/bot/announce">Announce &amp; Tag</a></td></tr>
<tr><td>🛡 Spam</td><td>Telegram links, forwards and quote spam</td><td><a href="/bot/antispam">Anti-Spam</a></td></tr>
<tr><td>🌊 Flood</td><td>Message rate limits</td><td><a href="/bot/antispam">Anti-Spam</a></td></tr>
<tr><td>🖼 Media</td><td>Allow or block photos, videos, stickers and files</td><td><a href="/bot/antispam">Anti-Spam</a></td></tr>
<tr><td>🔤 Alphabet</td><td>Block scripts you do not want (Arabic, Cyrillic, Chinese...)</td><td><a href="/bot/filters">Filters &amp; Rules</a></td></tr>
<tr><td>🔞 Adult</td><td>Porn image detection</td><td><a href="/bot/filters">Filters &amp; Rules</a></td></tr>
<tr><td>⚠️ Warnings</td><td>Warn system: strikes then punishment</td><td><a href="/bot/moderation">Moderation</a></td></tr>
<tr><td>🌙 Quiet</td><td>Night mode: silence the group on a schedule</td><td><a href="/bot/moderation">Moderation</a></td></tr>
<tr><td>🧹 Clean</td><td>Delete messages: del, delall, self-destruct</td><td><a href="/bot/moderation">Moderation</a></td></tr>
<tr><td>📜 Rules</td><td>Group rules members can read and must accept</td><td><a href="/bot/filters">Filters &amp; Rules</a></td></tr>
<tr><td>👮 Manager</td><td>Manage staff roles for this group</td><td><a href="/bot/staff">Roles &amp; Staff</a></td></tr>
<tr><td>🌐 Lang</td><td>Language and timezone for this group</td><td><a href="/bot/guide">Bot Menu</a></td></tr>
</table></div>
%s
<h2>Page 2: press ⏭ More</h2>
<div class="twrap"><table>
<tr><th>Button</th><th>Feature</th></tr>
<tr><td>🤬 Word Filter</td><td>Banned words and phrases</td></tr>
<tr><td>👥 Members</td><td>Member list tools</td></tr>
<tr><td>🔐 Access</td><td>Permissions: what regular members may do</td></tr>
<tr><td>📋 Log</td><td>Log channel: get a copy of moderation events</td></tr>
<tr><td>📏 Lengths</td><td>Minimum and maximum message length</td></tr>
<tr><td>🎭 Anonymous</td><td>Masked posting: members write without their name</td></tr>
<tr><td>⏰ Timed Posts</td><td>Recurring announcements on a schedule</td></tr>
<tr><td>💬 Commands</td><td>Personal commands: teach the bot custom replies</td></tr>
<tr><td>✨ Stickers</td><td>Magic stickers: the bot posts content when a sticker is used</td></tr>
<tr><td>💭 Comments</td><td>Discussion handling for linked channel comments</td></tr>
<tr><td>🧵 Topic</td><td>Topic/forum group support</td></tr>
</table></div>
%s
%s
""") % (ICONS["sliders"],
  fig("06-settings-1.png","The control panel: tap any button to configure that feature."),
  fig("06-settings-2.png","The bottom rows: Warnings, Quiet, Clean, Rules, Manager and Lang."),
  fig("06-settings-3.png","Press ⏭ More for page 2: Word Filter, Members, Access, Log, Lengths and more."),
  note("Changes apply immediately. If a feature is already 🟢 on, tapping it shows its options instead of turning it off - look for the <code>🟢 On</code> switch inside its screen.","tip")),
"The Engganyo bot group control panel: every setting button explained, from Verify and Portal to Word Filter and Timed Posts."),

# ------------------------------------------------------------------ portal
PAGES["portal"] = ("Portal (Verified Entry)","door", Tpl("""
<h1><span class="hicon">%s</span>Portal: verified entry with one-time links</h1>
<p class="lede">Portal is Engganyo's front door. Instead of joining straight in, new members tap a button, prove they are human in a private chat, and receive a personal one-time invite link.</p>
%s
<h2>How it works for members</h2>
<ol class="steps">
<li>You post the Portal card to your group (the bot can pin it).</li>
<li>A new person taps <strong>Enter Portal</strong> on that post, or uses your portal link.</li>
<li>In a private chat the bot checks they are real (a button or a small math question).</li>
<li>They get a <strong>one-time invite link</strong> that works only for them, and only for the minutes you allow.</li>
</ol>
%s
<h2>The Portal menu</h2>
<div class="twrap"><table>
<tr><th>Button</th><th>What it does</th></tr>
<tr><td><strong>🟢 On</strong></td><td>Turns Portal on or off for this group.</td></tr>
<tr><td><strong>🖱 Button / 🧮 Math</strong></td><td>The check new members pass: one tap, or a small math answer.</td></tr>
<tr><td><strong>⏱ Link Minutes</strong></td><td>How long a one-time link stays valid (default 10).</td></tr>
<tr><td><strong>✏️ Message</strong></td><td>The text shown on the Portal card in your group.</td></tr>
<tr><td><strong>🔗 Portal URL</strong></td><td>Your group's personal portal link to share anywhere.</td></tr>
<tr><td><strong>📮 Post Portal</strong></td><td>Posts (and can pin) the Portal card inside the group.</td></tr>
<tr><td><strong>📢 Portal Channel</strong></td><td>Send applicants to a channel for approval before they get in.</td></tr>
</table></div>
%s
%s
%s
""") % (ICONS["door"],
  note("Portal and <a href=\"/bot/verify\">Join &amp; Captcha</a> solve the same problem differently. Portal checks people <em>before</em> they join; Captcha checks them <em>after</em> they join. Portal is stronger against raids.","tip"),
  fig("09-portal.png","The Portal menu: on/off, check type, link lifetime, message and posting."),
  fig("20-group-portal-pin.png","In the group, the pinned Portal post greets newcomers.","wide"),
  note("One-time links stop link sharing dead: if a link leaks to a raid group, it still works for exactly one person and then dies.","note"),
  ""),
"Engganyo Portal: verified group entry with private checks and one-time invite links that expire."),

# ------------------------------------------------------------------ verification
PAGES["verify"] = ("Join & Captcha","check", Tpl("""
<h1><span class="hicon">%s</span>Join &amp; Verify (Captcha)</h1>
<p class="lede">The 🐕 Verify menu controls how people get into your group and how they prove they are human after joining.</p>
%s
<h2>Two ways to handle joins</h2>
<div class="twrap"><table>
<tr><th>Mode</th><th>What happens</th></tr>
<tr><td><strong>Straight in</strong></td><td>Anyone with the invite link joins immediately. The captcha (if on) checks them after they arrive.</td></tr>
<tr><td><strong>Ask to join</strong></td><td>Join requests go through Telegram's approval flow. Members request, staff or the bot approves.</td></tr>
</table></div>
<h2>The check itself</h2>
<ul>
<li><strong>Check: On / Off.</strong> When on, a new member cannot write until they pass the check.</li>
<li><strong>Math.</strong> The bot asks a small question like "3 + 4 = ?" - easy for a person, hard for a spam bot.</li>
<li><strong>Where.</strong> Run the check <strong>in private</strong> (the bot DMs the member) or <strong>in the group</strong> as a message.</li>
<li><strong>Time &amp; penalty.</strong> Pick how long they get and what happens if they fail or ignore it: kick, mute or ban.</li>
<li><strong>Card.</strong> Show a verification card message in the group so members know what is going on.</li>
</ul>
%s
%s
""") % (ICONS["check"],
  note("Private checks are the cleanest: the group stays quiet and the member proves themselves in a DM.","tip"),
  fig("12-verify.png","Join & Verify: join mode, check type, where it runs, penalty and the card toggle."),
  note("Pair this with <a href=\"/bot/greetings\">Welcome messages</a>: verify first, then greet - so only real members ever see your greeting.","note")),
"Engganyo join and captcha settings: straight-in vs ask-to-join, math checks, private or group verification, timeouts and penalties."),

# ------------------------------------------------------------------ greetings
PAGES["greetings"] = ("Welcome & Goodbye","wave", Tpl("""
<h1><span class="hicon">%s</span>Welcome &amp; Goodbye messages</h1>
<p class="lede">Greet every new member automatically, and say goodbye (or track exits) when they leave.</p>
%s
<h2>Welcome (👋 Greeting)</h2>
<div class="twrap"><table>
<tr><th>Option</th><th>What it does</th></tr>
<tr><td><strong>🟢 On</strong></td><td>Turns the greeting on or off.</td></tr>
<tr><td><strong>✏️ Edit Message</strong></td><td>Set the text. You can mention the member's name in it.</td></tr>
<tr><td><strong>🔒 In Private / 👥 In Group</strong></td><td>DM the greeting to the member, or post it in the group.</td></tr>
<tr><td><strong>♾ Always / 1️⃣ First Join</strong></td><td>Greet every join, or only the first time someone joins.</td></tr>
<tr><td><strong>🧹 Delete Last</strong></td><td>Remove the previous greeting so the group stays clean.</td></tr>
</table></div>
%s
<h2>Goodbye</h2>
<p>The <strong>👋 Goodbye</strong> menu mirrors it: a message posted when someone leaves the group. Useful to log exits or post a polite farewell.</p>
%s
%s
""") % (ICONS["wave"],
  note("Write greetings like a human. A short hello plus one useful link (rules, pinned post) beats a wall of text.","tip"),
  fig("13-greeting.png","The Greeting menu: switch, message, private or group, first-join only, delete-last."),
  note("First Join + Delete Last is the tidy combo for busy groups: every member gets greeted once, and the chat never fills with welcomes.","note")),
"Engganyo welcome and goodbye messages: greet new members in the group or privately, first-join only, auto-cleanup, and farewell posts."),

# ------------------------------------------------------------------ anti-spam
PAGES["antispam"] = ("Anti-Spam & Flood","shield", Tpl("""
<h1><span class="hicon">%s</span>Anti-Spam, Flood &amp; Media</h1>
<p class="lede">Three menus keep the group clean: <strong>🛡 Spam</strong> for link-style junk, <strong>🌊 Flood</strong> for message storms, and <strong>🖼 Media</strong> for files and stickers.</p>
%s
<h2>🛡 Spam Shield</h2>
<div class="twrap"><table>
<tr><th>Toggle</th><th>Blocks</th></tr>
<tr><td><strong>⛓ All Links</strong></td><td>Any URL at all. The strictest option.</td></tr>
<tr><td><strong>✈️ TG Links</strong></td><td>Telegram links only (t.me, group links). Stops cross-group advertising.</td></tr>
<tr><td><strong>🔁 Forwards</strong></td><td>Forwarded messages - the usual vehicle for spam.</td></tr>
<tr><td><strong>💬 Quotes</strong></td><td>Quote-style spam content.</td></tr>
</table></div>
<p>Each shield deletes the message. Pair it with <a href="/bot/moderation">Warnings</a> so repeat offenders get punished automatically.</p>
<h2>🌊 Flood</h2>
<p>Flood limits how many messages a member may send in a short window. Over the limit and the bot acts: delete, mute or worse - you choose the penalty in the menu.</p>
<h2>🖼 Media</h2>
<p>Choose which media types are allowed: photos, videos, GIFs, stickers, voice, files, polls, games. Block what your group does not need - for example, no stickers during serious hours.</p>
%s
%s
""") % (ICONS["shield"],
  fig("07-spam-shield.png","The Spam Shield menu: All Links, TG Links, Forwards and Quotes."),
  note("Start with TG Links + Forwards. That kills most drive-by spam while normal links still work.","tip"),
  note("Remember the bot needs <strong>delete messages</strong> admin permission or it can only warn, not remove.","warn")),
"Engganyo anti-spam tools: block links, Telegram links, forwards and quotes, rate-limit floods, and control which media types are allowed."),

# ------------------------------------------------------------------ filters
PAGES["filters"] = ("Filters & Rules","filter", Tpl("""
<h1><span class="hicon">%s</span>Filters &amp; Rules</h1>
<p class="lede">Content filters decide <em>what</em> may be written; rules decide <em>who</em> may write at all.</p>
<h2>🔤 Alphabet filter</h2>
<p>Block whole writing scripts. If your group is English-speaking, messages in Arabic, Cyrillic, Chinese, Hindi or Bengali (common spam sources) can be stopped automatically. For each script pick an action:</p>
<ul>
<li><strong>Off</strong> - allowed</li>
<li><strong>Warn</strong> - delete and count a strike</li>
<li><strong>Kick</strong> - remove the member (they can rejoin)</li>
<li><strong>Mute</strong> - they stay but cannot write</li>
<li><strong>Ban</strong> - removed and cannot return</li>
</ul>
<p><strong>Delete Messages</strong> controls whether the offending message is removed too.</p>
%s
<h2>🔞 Adult filter</h2>
<p>Detects porn images automatically and deletes them. Turn it on once and forget it.</p>
<h2>🤬 Word Filter</h2>
<p>Your own banned-words list. Add words or phrases; the bot deletes messages containing them. Perfect for competitor names, scam phrases or slurs.</p>
<h2>📏 Lengths</h2>
<p>Minimum and maximum message length. A minimum kills one-letter spam; a maximum stops pasted walls of text.</p>
<h2>🎫 Require (obligations)</h2>
<p>Make members complete something before they may write - like joining your channel. New members see the requirement and unlock the group by doing it.</p>
<h2>📜 Rules</h2>
<p>Store your group rules in the bot. Members can read them with a command, and you can ask newcomers to accept them.</p>
%s
%s
""") % (ICONS["filter"],
  fig("08-alphabet.png","The Alphabet filter: per-script actions from Off to Ban, plus delete control."),
  note("Name blocks also live here: you can block members whose <em>name</em> contains banned words - catches 'DM me for crypto' profiles before they even write.","tip"),
  note("Be careful with Alphabet + Ban in international groups. Warn first, ban only what is truly spam in your community.","warn")),
"Engganyo content filters: alphabet/script blocking, adult image detection, banned words, message length limits, join obligations and group rules."),

# ------------------------------------------------------------------ moderation
PAGES["moderation"] = ("Moderation & Cleanup","gavel", Tpl("""
<h1><span class="hicon">%s</span>Moderation &amp; Cleanup</h1>
<p class="lede">The quiet machinery that keeps order: warnings, night mode, message deletion, entry control and staff tools.</p>
<h2>⚠️ Warnings</h2>
<p>Strikes for bad behavior. Filters (spam, words, alphabet) can add a strike instead of acting immediately. After the limit you set, the bot punishes automatically - mute, kick or ban.</p>
<h2>🌙 Quiet (night mode)</h2>
<p>Silence the group on a schedule - for example 23:00 to 07:00 in your timezone. Members cannot write during quiet hours; staff still can.</p>
<h2>🧹 Clean (delete messages)</h2>
<div class="twrap"><table>
<tr><th>Command</th><th>What it does</th></tr>
<tr><td><code>/del</code> (reply)</td><td>Delete the replied message.</td></tr>
<tr><td><code>/delall</code></td><td>Delete many messages at once (bulk cleanup).</td></tr>
<tr><td><code>/multidel</code></td><td>Delete a whole set of messages in one go.</td></tr>
<tr><td>Self-destruct</td><td>Messages auto-delete after the time you set.</td></tr>
</table></div>
<h2>🎟 Entries (join control)</h2>
<ul>
<li><strong>Join block</strong> - block new joins entirely (lockdown mode).</li>
<li><strong>Leave block</strong> - punish members who leave and rejoin.</li>
<li><strong>Multi-join</strong> - catch people who join, leave, rejoin repeatedly.</li>
<li><strong>Bot add</strong> - stop members from adding their own bots.</li>
</ul>
<h2>👥 Members &amp; 🔐 Access</h2>
<p>Members lists everyone the bot knows in the group. Access defines what regular members may do (post media, add bots, use commands) vs what needs staff rank.</p>
<h2>📋 Log channel</h2>
<p>Point the bot at a private channel and every moderation event (deletions, warnings, joins, verifications) is logged there. Your audit trail, invisible to members.</p>
%s
%s
%s
""") % (ICONS["gavel"],
  fig("06-settings-2.png","The settings rows that hold these tools: Warnings, Quiet, Clean, Rules, Manager."),
  note("A log channel is the best upgrade for any serious group: when something looks wrong, the log tells you exactly what the bot did and why.","tip"),
  note("Quiet mode uses the timezone you set under 🌐 Lang on the settings panel - check it once.","note")),
"Engganyo moderation tools: warning strikes, night mode, message deletion commands, join control, member permissions and a private log channel."),

# ------------------------------------------------------------------ announce
PAGES["announce"] = ("Announce & Tag","mega", Tpl("""
<h1><span class="hicon">%s</span>Announcements &amp; Tagging</h1>
<p class="lede">Reach your members: tag everyone at once, schedule posts, give the bot custom commands and let members reach staff.</p>
%s
<h2>🔔 Tag Everyone</h2>
<div class="twrap"><table>
<tr><th>Tool</th><th>How to use it</th></tr>
<tr><td><code>@all</code></td><td>Type it anywhere in a staff message - the bot pings the whole group.</td></tr>
<tr><td><code>@thread</code></td><td>Same, but only pings people inside the current thread.</td></tr>
<tr><td><code>/mentionall</code> (reply)</td><td>Repost the replied message with a real mention to everyone.</td></tr>
<tr><td>Hide users</td><td>Announce without showing individual usernames.</td></tr>
</table></div>
<h2>@ Mentions (admin-on-duty)</h2>
<p>Members type <code>@admin</code> and the bot notifies your staff. Set which role receives the ping in the menu.</p>
<h2>⏰ Timed Posts (recurring)</h2>
<p>Schedule messages that repeat: daily reminders, weekly rules, event countdowns. Set the text, the interval, and the bot posts forever until you stop it.</p>
<h2>💬 Commands (personal commands)</h2>
<p>Teach the bot your own commands: <code>/rules</code> could reply with your rules, <code>/price</code> with your price list. Anyone in the group can then use them.</p>
<h2>✨ Magic Stickers</h2>
<p>Bind content to a sticker: when someone posts that sticker, the bot replies with your message - a fun way to answer FAQs.</p>
<h2>🎭 Anonymous &amp; 🧵 Topic &amp; 💭 Comments</h2>
<ul>
<li><strong>Anonymous</strong> lets members post through the bot without their name showing.</li>
<li><strong>Topic</strong> adapts the bot to forum-style topic groups.</li>
<li><strong>Comments</strong> manages discussion threads under your channel's posts.</li>
</ul>
%s
""") % (ICONS["mega"],
  fig("11-tagall.png","Tag Everyone: @all, @thread, /mentionall and hidden announcements."),
  note("@all pings are powerful and annoying in equal measure. Keep them for moments that matter - your members will thank you.","tip")),
"Engganyo announcements: tag everyone with @all, admin-on-duty mentions, recurring timed posts, custom commands and magic stickers."),

# ------------------------------------------------------------------ invite contest
PAGES["contest"] = ("Invite Contest","trophy", Tpl("""
<h1><span class="hicon">%s</span>Invite Contest</h1>
<p class="lede">Turn growth into a game: members get ranked by how many people they bring into the group.</p>
%s
<h2>How it works</h2>
<ol class="steps">
<li>Every member gets a personal invite link (<code>/mylink</code>).</li>
<li>When someone joins through that link, the inviter scores a point.</li>
<li>The leaderboard (<code>/topinvites</code>) ranks everyone.</li>
</ol>
<h2>Menu options</h2>
<div class="twrap"><table>
<tr><th>Button</th><th>What it does</th></tr>
<tr><td><strong>🟢 On</strong></td><td>Starts or stops counting.</td></tr>
<tr><td><strong>🚪 Leavers Lose the Point</strong></td><td>If an invited person leaves, the point is taken back. Stops fake invites.</td></tr>
<tr><td><strong>🏆 Ranking</strong></td><td>Shows the leaderboard in the group.</td></tr>
<tr><td><strong>🔗 My Link</strong></td><td>Your own invite link to share.</td></tr>
<tr><td><strong>✏️ Points</strong></td><td>Manually give or remove points (<code>/invitepoints @user +3</code>).</td></tr>
<tr><td><strong>🔄 Reset</strong></td><td>Wipe the scoreboard for a fresh round.</td></tr>
</table></div>
%s
%s
""") % (ICONS["trophy"],
  fig("10-contest.png","The Invite Contest menu with ranking, leavers-lose-points and reset."),
  note("Always leave Leavers Lose the Point on - otherwise members invite throwaway accounts that quit immediately.","warn"),
  note("Commands your members use: <code>/topinvites</code> leaderboard, <code>/myinvites</code> their own score, <code>/mylink</code> their personal link.","note")),
"Engganyo invite contest: rank members by invites with personal links, anti-cheat for leavers, manual points and leaderboard resets."),

# ------------------------------------------------------------------ roles
PAGES["staff"] = ("Roles & Staff","users", Tpl("""
<h1><span class="hicon">%s</span>Roles &amp; Staff</h1>
<p class="lede">Engganyo has its own staff system inside your group - richer than Telegram's simple admin list.</p>
<h2>The role ladder</h2>
<div class="twrap"><table>
<tr><th>Role</th><th>Can do</th></tr>
<tr><td><strong>Founder</strong></td><td>Everything. The group's owner in the bot's eyes.</td></tr>
<tr><td><strong>Co-Founder</strong></td><td>Nearly everything; the trusted second-in-command.</td></tr>
<tr><td><strong>Admin</strong></td><td>Full moderation plus changing most settings.</td></tr>
<tr><td><strong>Moderator</strong></td><td>Day-to-day moderation: warn, mute, delete.</td></tr>
<tr><td><strong>Chat Cleaner</strong></td><td>Deletes messages only - perfect for spam watchers.</td></tr>
<tr><td><strong>Muter</strong></td><td>Can mute but not ban.</td></tr>
<tr><td><strong>Helper</strong></td><td>Light tools: answers, mentions, member info.</td></tr>
<tr><td><strong>Free</strong></td><td>Exempt from filters - for VIPs who should never be auto-punished.</td></tr>
</table></div>
<h2>👮 Manager</h2>
<p>The Manager button on the settings panel is where you assign these roles. Pick a member, pick a rank, done. You can promote, demote and remove staff there anytime.</p>
<h2>Staff Chat</h2>
<p>From the Guide you can set up a private staff room: a separate group where your team coordinates, sees alerts and discusses members out of the public eye.</p>
%s
%s
""") % (ICONS["users"],
  fig("03-staff-chat.png","The built-in Guide explains staff chat setup step by step."),
  note("Small groups need only two ranks: Admins (full power) and Moderators (daily cleanup). Add finer ranks only when your team grows.","tip")),
"Engganyo staff roles: Founder, Co-Founder, Admin, Moderator, Chat Cleaner, Muter, Helper and Free, plus the private staff chat."),

# ------------------------------------------------------------------ my bots
PAGES["mybots"] = ("My Bots (Clones)","bot", Tpl("""
<h1><span class="hicon">%s</span>My Bots: your own branded copy</h1>
<p class="lede">Run Engganyo under your own bot name and avatar. To your members it looks like a completely custom bot - Engganyo does the work.</p>
%s
<h2>Create your clone</h2>
<ol class="steps">
<li>Open <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> in Telegram and send <code>/newbot</code>. Pick a name and username, and BotFather gives you a <strong>token</strong>.</li>
<li>In Engganyo, tap <strong>🤖 My Bots</strong> and send that token.</li>
<li>Your bot is now alive and running Engganyo. Add it to groups exactly like the main bot.</li>
</ol>
<h2>Managing clones</h2>
<ul>
<li>The My Bots screen lists every clone with its username.</li>
<li><strong>Tap one to remove it.</strong> The clone stops working; the groups keep their settings if you add it back later.</li>
<li>Clone owners also see the <strong>🎨 Start Studio</strong> button on the main menu for extra customization.</li>
</ul>
%s
%s
""") % (ICONS["bot"],
  fig("14-mybots.png","My Bots: your clones, one tap to remove. Add more with a BotFather token."),
  note("Never share your BotFather token with anyone but the bot itself - a token is full control of that bot.","warn"),
  note("Why clone? Branding. Your community sees @YourGuardBot everywhere, and you keep every Engganyo feature.","tip")),
"Create your own branded Engganyo clone bot: get a token from BotFather, add it in My Bots, and run the full feature set under your name."),

# ------------------------------------------------------------------ account linking
PAGES["linking"] = ("Link engganyo.com","link", Tpl("""
<h1><span class="hicon">%s</span>Linking your engganyo.com account</h1>
<p class="lede">Connect your Telegram to your engganyo.com profile and the two sides work together.</p>
<h2>The three commands</h2>
<div class="twrap"><table>
<tr><th>Command</th><th>What it does</th></tr>
<tr><td><code>/connect</code></td><td>Starts linking. The bot gives you a code or link to confirm on engganyo.com.</td></tr>
<tr><td><code>/status</code></td><td>Shows whether this Telegram account is linked, and to which profile.</td></tr>
<tr><td><code>/disconnect</code></td><td>Unlinks the account.</td></tr>
</table></div>
%s
<h2>Why link?</h2>
<ul>
<li>Your Engganyo platform profile knows your Telegram - tasks, referrals and notifications can reach you here.</li>
<li><strong>🤩 Join Us</strong> on the main menu shows the live platform card: creators online, tasks done, countries.</li>
</ul>
%s
%s
""") % (ICONS["link"],
  fig("19-status.png","/status tells you instantly whether the link exists."),
  fig("04-join-us.png","Join Us: the live engganyo.com promo card inside the bot."),
  note("No account yet? Create one free at <a href=\"https://engganyo.com\">engganyo.com</a>, then come back and send <code>/connect</code>.","note")),
"Link your Telegram to engganyo.com: /connect to link, /status to check, /disconnect to unlink."),

# ------------------------------------------------------------------ faq
PAGES["faq"] = ("FAQ & Commands","help", Tpl("""
<h1><span class="hicon">%s</span>FAQ &amp; Command Reference</h1>
<p class="lede">Quick answers and every command in one place.</p>
<h2>Frequently asked</h2>
<h3>The bot does nothing in my group. Why?</h3>
<p>Almost always missing admin rights. Re-add the bot through <strong>🚀 Add Me to a Group</strong> and accept the admin request. Deleting, muting and greeting all need admin.</p>
<h3>My group does not show in My Communities.</h3>
<p>The bot must be a member <em>and</em> admin there, and you must be an admin too. Fix that, then open My Communities again.</p>
<h3>Portal links say "expired".</h3>
<p>Portal links are one-time and time-limited (default 10 minutes). The member should request a fresh one by tapping Enter Portal again. You can raise the lifetime under <a href="/bot/portal">Portal &rarr; Link Minutes</a>.</p>
<h3>Can members see my settings?</h3>
<p>No. All configuration happens in your private chat with the bot. Members only see results: greetings, portal posts, deletions.</p>
<h3>What does -EN mean in the language list?</h3>
<p>Not translated yet. Those languages fall back to English for untranslated parts.</p>
<h3>The bot replies one message at a time - is it stuck?</h3>
<p>That is deliberate: the bot answers one request at a time so menus never collide. Just wait a second and send again.</p>
<h2>Command reference</h2>
<div class="twrap"><table>
<tr><th>Command</th><th>Where</th><th>What it does</th></tr>
<tr><td><code>/start</code></td><td>Bot DM</td><td>Open the main menu.</td></tr>
<tr><td><code>/connect</code></td><td>Bot DM</td><td>Link to your engganyo.com account.</td></tr>
<tr><td><code>/status</code></td><td>Bot DM</td><td>Check the account link.</td></tr>
<tr><td><code>/disconnect</code></td><td>Bot DM</td><td>Unlink the account.</td></tr>
<tr><td><code>/topinvites</code></td><td>Group</td><td>Invite contest leaderboard.</td></tr>
<tr><td><code>/myinvites</code></td><td>Group</td><td>Your own invite score.</td></tr>
<tr><td><code>/mylink</code></td><td>Group</td><td>Your personal invite link.</td></tr>
<tr><td><code>/invitepoints @user +3</code></td><td>Group</td><td>Give or remove contest points.</td></tr>
<tr><td><code>/invitereset</code></td><td>Group</td><td>Reset the contest scoreboard.</td></tr>
<tr><td><code>/del</code> (reply)</td><td>Group</td><td>Delete the replied message.</td></tr>
<tr><td><code>/delall</code></td><td>Group</td><td>Bulk-delete recent messages.</td></tr>
<tr><td><code>/multidel</code></td><td>Group</td><td>Delete a set of messages.</td></tr>
<tr><td><code>/mentionall</code> (reply)</td><td>Group</td><td>Mention everyone under a message.</td></tr>
<tr><td><code>@all</code></td><td>Group</td><td>Tag the whole group in a staff message.</td></tr>
<tr><td><code>@admin</code></td><td>Group</td><td>Members ping the staff on duty.</td></tr>
<tr><td><code>@thread</code></td><td>Group</td><td>Tag everyone in the current thread.</td></tr>
</table></div>
%s
""") % (ICONS["help"],
  note("Still stuck? Tap <strong>💬 Support</strong> in the bot - a real person answers there.","tip")),
"Engganyo bot FAQ and complete command reference: /start, /connect, invite contest commands, deletion commands and tagging."),

os.makedirs(os.path.join(HERE,"assets"),exist_ok=True)
with open(os.path.join(HERE,"assets","docs.css"),"w") as f: f.write(CSS)
with open(os.path.join(HERE,"assets","docs.js"),"w") as f: f.write(JS)

for slug,v in PAGES.items():
    if len(v)==1 and isinstance(v[0],tuple): v=v[0]
    title,icon,body,desc = v
    with open(os.path.join(HERE,slug+".html"),"w",newline="\n") as f:
        f.write(page(slug,title,icon,body,desc))
    print("wrote",slug+".html")
print("done", len(PAGES), "pages")
