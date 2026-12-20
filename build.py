#!/usr/bin/env python3
"""Builds the R&R portal pages from src/ (GitHub Pages serves the built files, not src/).

Usage (from the repo root):  python3 build.py

  index.html               hub: sign-in, portal tiles, change my code      (src/hub)
  od/index.html            EXPO OD portal                                  (src/od)
  thanksgiving/index.html  Thanksgiving portal                             (src/tg)
  admin/index.html         Admin: people and codes, full activity log      (src/admin)
  analytics/index.html     R&R Analytics: the owner's app; only the block between the
                           <!--rr-core--> markers is rewritten (sign-in, shared storage, log)

Every page gets src/shared: top.html + base.css + theme.css (look), core.js (sign-in, database calls, modal,
log), end.html (footer, modal) and fx.js (3D background and motion; nothing in it is needed for the app to work).
Supabase URL and the public anon key are below; the anon key is meant to be public (it can only call the
od_/rr_/tg_/an_ functions, which check the sign-in session themselves).
"""
import os, re
ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')
SB_URL = 'https://hadlkbepvyeuvbnhbpei.supabase.co'
SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhhZGxrYmVwdnlldXZibmhicGVpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczOTc1NjQsImV4cCI6MjExMjk3MzU2NH0.2l8xLDwjI6lTK-B9ijRma-774ugzpQO_4NBdJbODgRM'
SB_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js'

PAGES = [
    # id, output, title, small label, footer word, roles allowed, extra JS files, header extras, quiet views, small-hero views
    dict(id='hub', out='index.html', title='Registration and Reception', label='R&amp;R · Home', big='PORTAL',
         roles=[], js=['app.js'], opx='', quiet='', small='my-code',
         desc='Registration and Reception (R&R) committee portal: sign in to open R&R Analytics, EXPO OD, Thanksgiving and Admin.'),
    dict(id='od', out='od/index.html', title='Registration and Reception · EXPO OD Portal', label='R&amp;R · EXPO OD Portal', big='EXPO',
         roles=['organiser', 'manager', 'coordinator'], js=['parse.js', 'app.js'],
         opx='<span class="conn" id="sconn"><i></i><span id="sconnT">POC data: not loaded</span></span>',
         quiet='scan-poc scan-rep', small='records setup club-details',
         desc='EXPO OD portal of the R&R committee: scan event POCs and club volunteers, issue on-duty records, registers, exports and a student OD lookup.'),
    dict(id='tg', out='thanksgiving/index.html', title='Registration and Reception · Thanksgiving Portal', label='R&amp;R · Thanksgiving Portal', big='THANKS',
         roles=['organiser', 'manager', 'coordinator'], js=['app.js'], opx='', quiet='scan', small='records setup log',
         desc='Thanksgiving portal of the R&R committee: meal verification by VIT ID scan, veg / non-veg, one serving per person per meal.'),
    dict(id='admin', out='admin/index.html', title='Registration and Reception · Admin', label='R&amp;R · Admin', big='ADMIN',
         roles=['organiser'], js=['app.js'], opx='', quiet='', small='people log',
         desc='Admin for the R&R portal: people and codes, and the full activity log.'),
]

def rd(*p):
    with open(os.path.join(SRC, *p), encoding='utf-8') as f:
        return f.read()

def put(rel, text):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)

def js_block(page, root):
    cfg = 'const RR_PAGE={id:%r,root:%r,roles:%s};\n' % (page['id'], root, '[' + ','.join(repr(r) for r in page['roles']) + ']')
    core = rd('shared', 'core.js').replace('__SB_URL__', SB_URL).replace('__SB_KEY__', SB_KEY)
    parts = [cfg, core] + [rd(page['id'], f).replace('export ', '') for f in page['js']]
    return '<script>\n{\n' + '\n'.join(parts) + '\n}\n</script>\n'

css = rd('shared', 'base.css') + '\n' + rd('shared', 'theme.css')
hero_tpl = ('<div class="hero" id="hero" aria-hidden="true"><div class="hero-tag"><span class="e1">Registration</span> <span class="e2">and</span> '
            '<span class="e3">Reception</span></div><p class="hero-sub"><span class="ln"></span>{label}<span class="ln r"></span></p></div>')

for pg in PAGES:
    depth = pg['out'].count('/')
    root = '../' * depth or './'
    top = rd('shared', 'top.html')
    for k, v in {'TITLE': pg['title'], 'DESC': pg['desc'], 'CSS': css, 'PAGE': pg['id'], 'QUIET': pg['quiet'], 'SMALL': pg['small'],
                 'ROOT': root, 'LABEL': pg['label'], 'OPX': pg['opx'], 'HOMEHIDE': 'hidden' if pg['id'] == 'hub' else '',
                 'NAV': rd(pg['id'], 'nav.html').rstrip()}.items():
        top = top.replace('{{%s}}' % k, v)
    body = rd(pg['id'], 'body.html').replace('<!--hero-->', hero_tpl.format(label=pg['label']))
    end = rd('shared', 'end.html').replace('{{LABEL}}', pg['label']).replace('{{BIG}}', pg['big'])
    out = (top + body + end + '<script src="%s"></script>\n' % SB_JS + js_block(pg, root)
           + '<script type="module">\n' + rd('shared', 'fx.js') + '\n</script>\n</body>\n</html>\n')
    put(pg['out'], out)
    print('built %-24s (%d KB)' % (pg['out'], len(out) // 1024))

# R&R Analytics: the app's own file, with the shared sign-in / storage / log block between the markers
AN = os.path.join(ROOT, 'analytics', 'index.html')
if os.path.exists(AN) and os.path.exists(os.path.join(SRC, 'analytics', 'bridge.js')):
    with open(AN, encoding='utf-8') as f:
        a = f.read()
    page = dict(id='analytics', roles=['organiser', 'manager'], js=['bridge.js'])
    block = ('<!--rr-core-->\n<style>\n' + rd('analytics', 'bridge.css') + '\n</style>\n' + rd('analytics', 'bridge.html')
             + '<script src="%s"></script>\n' % SB_JS + js_block(page, '../') + '<!--/rr-core-->')
    if '<!--rr-core-->' in a:
        a = re.sub(r'<!--rr-core-->.*?<!--/rr-core-->', lambda m: block, a, flags=re.S)
    else:
        i = a.rindex('</body>')
        a = a[:i] + block + '\n' + a[i:]
    with open(AN, 'w', encoding='utf-8') as f:
        f.write(a)
    print('built analytics/index.html (%d KB, core block only)' % (len(a) // 1024))
