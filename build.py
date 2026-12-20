#!/usr/bin/env python3
"""Builds the R&R portal from src/ into ONE page, index.html (GitHub Pages serves the built file, not src/).

Usage (from the repo root):  python3 build.py

index.html holds every portal: hub (src/hub: sign-in, tiles, my code), EXPO OD (src/od), Thanksgiving (src/tg),
Admin (src/admin) and R&R Analytics (src/analytics). Each portal's nav, header extras and body are <template>s;
src/shared/shell.js mounts one portal at a time (address '#view', or '#portal:view' to switch portal) and stops
its timers, listeners and live channels when another portal opens. Each portal's code is wrapped in MOUNT[id](S).
od/, thanksgiving/, admin/ and analytics/ hold only small redirects, so old links keep working.

Shared parts (src/shared): top.html + base.css + theme.css (look), core.js (sign-in, database calls, modal, log),
shell.js (portal switching, footer sizing), end.html (footer, modal) and fx.js (3D background and motion).
Analytics' own stylesheet is fenced to #anRoot here (scope_css), so it cannot restyle the other portals; its two
spreadsheet libraries load from the CDN only when Analytics (or an Excel export) is opened.
Supabase URL and the public anon key are below; the anon key is meant to be public (it can only call the
od_/rr_/tg_/an_ functions, which check the sign-in session themselves).
"""
import os, re
ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')
SB_URL = 'https://hadlkbepvyeuvbnhbpei.supabase.co'
SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhhZGxrYmVwdnlldXZibmhicGVpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczOTc1NjQsImV4cCI6MjExMjk3MzU2NH0.2l8xLDwjI6lTK-B9ijRma-774ugzpQO_4NBdJbODgRM'
SB_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js'

PORTALS = [
    # id, title, small label, footer word, roles allowed, JS files, quiet views (no decorations), small-hero views
    dict(id='hub', title='Registration and Reception', label='R&amp;R · Home', big='PORTAL', roles=[], js=['app.js'], quiet='', small='my-code'),
    dict(id='od', title='Registration and Reception · EXPO OD Portal', label='R&amp;R · EXPO OD Portal', big='EXPO',
         roles=['organiser', 'manager', 'coordinator'], js=['parse.js', 'app.js'], quiet='scan-poc scan-rep', small='records setup club-details'),
    dict(id='tg', title='Registration and Reception · Thanksgiving Portal', label='R&amp;R · Thanksgiving Portal', big='THANKS',
         roles=['organiser', 'manager', 'coordinator'], js=['app.js'], quiet='scan', small='records setup log'),
    dict(id='admin', title='Registration and Reception · Admin', label='R&amp;R · Admin', big='ADMIN', roles=['organiser'], js=['app.js'], quiet='', small='people log'),
    dict(id='analytics', title='Registration and Reception · R&R Analytics', label='R&amp;R · Registration Analytics', big='ANALYTICS',
         roles=['organiser', 'manager'], js=['bridge.js'], quiet='', small=''),
]
DESC = 'Registration and Reception (R&R) committee portal: R&R Analytics, EXPO OD, Thanksgiving and Admin, behind one sign-in.'

def rd(*p):
    with open(os.path.join(SRC, *p), encoding='utf-8') as f:
        return f.read()

def rdo(*p):
    return rd(*p) if os.path.exists(os.path.join(SRC, *p)) else ''

def put(rel, text):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)

# ---------- Analytics' stylesheet, fenced to #anRoot ----------
AN = '#anRoot'
DROP_SEL = re.compile(r'#fx3d|#fxBtn|\.lenis|\.topbar|\.nav-drawer|\.nav-backdrop|\.hamburger|\.deco\b|\.rfoot-big|\.app-footer|body::before|::selection|\.zap|\.cursor|\.credits')
KEEP_BODY = ('font-family', 'color', 'line-height', 'letter-spacing')

def scope_sel(sel):
    sel = sel.strip()
    if not sel or DROP_SEL.search(sel):
        return None
    m = re.match(r'(:root|html)((?:\[[^\]]*\]|:not\([^)]*\))*)\s*(.*)$', sel, re.S)
    if m:
        rest = m.group(3)
        if rest.startswith('body'):
            rest = rest[4:].lstrip()
        return 'html%s %s%s' % (m.group(2), AN, (' ' + rest) if rest else '')
    if re.match(r'body\b', sel):
        return AN + sel[4:]
    return AN + ' ' + sel

def scope_block(css, theme_frames):
    out, i, n = [], 0, len(css)
    while i < n:
        j = css.find('{', i)
        if j < 0:
            break
        pre = css[i:j].strip()
        depth, k = 1, j + 1
        while depth and k < n:
            if css[k] == '{': depth += 1
            elif css[k] == '}': depth -= 1
            k += 1
        inner = css[j + 1:k - 1]
        i = k
        if pre.startswith('@media') or pre.startswith('@supports'):
            sub = scope_block(inner, theme_frames)
            if sub.strip():
                out.append(pre + '{' + sub + '}')
        elif pre.startswith('@keyframes'):
            if pre.split()[1] not in theme_frames:
                out.append(pre + '{' + inner + '}')
        elif pre.startswith('@'):
            out.append(pre + '{' + inner + '}')
        else:
            parts = [x.strip() for x in pre.split(',')]
            sels = [x for x in (scope_sel(p) for p in parts) if x]
            if not sels:
                continue
            decl = inner
            # the old page body: keep its type settings, not its background, margins or top-bar padding
            if any(re.fullmatch(r'(?:(?::root|html)\S*\s+)?body', x) for x in parts):
                decl = ';'.join(d for d in inner.split(';') if d.split(':')[0].strip() in KEEP_BODY)
            out.append(','.join(sels) + '{' + decl + '}')
    return '\n'.join(out)

def scope_css(css):
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    frames = set(re.findall(r'@keyframes\s+([\w-]+)', rd('shared', 'theme.css') + rd('shared', 'base.css')))
    return scope_block(css, frames)

# ---------- one page ----------
hero_tpl = ('<div class="hero" id="hero" aria-hidden="true"><div class="hero-tag"><span class="e1">Registration</span> <span class="e2">and</span> '
            '<span class="e3">Reception</span></div><p class="hero-sub"><span class="ln"></span>{label}<span class="ln r"></span></p></div>')

def js_str(v):
    return "'" + v.replace('\\', '\\\\').replace("'", "\\'") + "'"

def portal_js(pg):
    src = '\n'.join(rd(pg['id'], f).replace('export ', '') for f in pg['js'])
    if pg['id'] == 'analytics':
        src = src.replace('/*@@APP@@*/', rd('analytics', 'app.js').replace('document.addEventListener(', '__S.don(').replace('window.addEventListener(', '__S.on('))
    src = src.replace('document.addEventListener(', '__S.don(').replace('window.addEventListener(', '__S.on(').replace('sb.channel(', '__S.channel(')
    return ('MOUNT.%s=function(__S){\nconst setTimeout=__S.setTimeout,setInterval=__S.setInterval,addEventListener=__S.on,rpc=__S.rpc,sleep=__S.sleep,boot=__S.boot;\n'
            'RR_HOOK.onSignedOut=typeof onSignedOut==="function"?onSignedOut:null;RR_HOOK.logEdOf=typeof logEdOf==="function"?logEdOf:null;\n'
            % pg['id'] + src + '\n};\n')

css = rd('shared', 'base.css') + '\n' + rd('shared', 'theme.css') + '\n' + scope_css(rd('analytics', 'app.css')) + '\n' + rd('analytics', 'bridge.css')
top = rd('shared', 'top.html')
for k, v in {'TITLE': 'Registration and Reception', 'DESC': DESC, 'CSS': css}.items():
    top = top.replace('{{%s}}' % k, v)
tpl = []
for pg in PORTALS:
    body = rd(pg['id'], 'body.html').replace('<!--hero-->', hero_tpl.format(label=pg['label']))
    tpl.append('<template id="tn-%s">\n%s</template>\n<template id="tx-%s">%s</template>\n<template id="tb-%s">\n%s</template>\n'
               % (pg['id'], rd(pg['id'], 'nav.html'), pg['id'], rdo(pg['id'], 'opx.html'), pg['id'], body))
cfg = 'const PORTALS={%s};\n' % ','.join('%s:{title:%s,label:%s,big:%s,roles:[%s],quiet:%s,small:%s}' % (
    pg['id'], js_str(pg['title']), js_str(pg['label']), js_str(pg['big']), ','.join(repr(r) for r in pg['roles']), js_str(pg['quiet']), js_str(pg['small'])) for pg in PORTALS)
core = rd('shared', 'core.js').replace('__SB_URL__', SB_URL).replace('__SB_KEY__', SB_KEY)
script = '<script>\n{\n' + cfg + core + '\n' + rd('shared', 'shell.js') + '\n' + ''.join(portal_js(pg) for pg in PORTALS) + 'shellRoute();\n}\n</script>\n'
out = (top + ''.join(tpl) + rd('shared', 'end.html') + '<script src="%s"></script>\n' % SB_JS + script
       + '<script type="module">\n' + rd('shared', 'fx.js') + '\n</script>\n</body>\n</html>\n')
put('index.html', out)
print('built index.html (%d KB)' % (len(out.encode()) // 1024))

# old addresses: a tiny page that sends the visitor to the same place inside index.html
STUB = ('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Registration and Reception</title><meta name="robots" content="noindex">'
        '<script>location.replace("../#%s:"+location.hash.slice(1))</script></head><body><a href="../">Registration and Reception</a></body></html>\n')
for d, p in [('od', 'od'), ('thanksgiving', 'tg'), ('admin', 'admin'), ('analytics', 'analytics')]:
    put(d + '/index.html', STUB % p)
print('built redirects: od/ thanksgiving/ admin/ analytics/')
