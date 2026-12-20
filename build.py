#!/usr/bin/env python3
"""Builds the single-page portal (index.html in the repo root) from the files in src/.

Usage (from the repo root):  python3 build.py
Supabase URL and the public anon key are below; the anon key is meant to be public (it can only call the od_* functions).
"""
import os
ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')
SB_URL = 'https://hadlkbepvyeuvbnhbpei.supabase.co'
SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhhZGxrYmVwdnlldXZibmhicGVpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczOTc1NjQsImV4cCI6MjExMjk3MzU2NH0.2l8xLDwjI6lTK-B9ijRma-774ugzpQO_4NBdJbODgRM'

def rd(n):
    with open(os.path.join(SRC, n), encoding='utf-8') as f:
        return f.read()

head = rd('head.html')
parse = rd('parse.js').replace('export ', '')
client = rd('client.js').replace('__SB_URL__', SB_URL).replace('__SB_KEY__', SB_KEY)
theme = '<style>\n' + rd('theme.css') + '\n</style>\n'
out = (head + theme
       + '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js"></script>\n'
       + '<script>\n{\n' + parse + '\n' + client + '\n}\n</script>\n'
       + '<script type="module">\n' + rd('fx.js') + '\n</script>\n</body>\n</html>\n')
with open(os.path.join(ROOT, 'index.html'), 'w', encoding='utf-8') as f:
    f.write(out)
print('built index.html (%d KB)' % (len(out) // 1024))
