#!/usr/bin/env python3
"""Package the complete source tree; optionally add original private SmartAssist inputs
outside the repository directory. SHA256 every member and verify ZIP CRCs.
"""
from __future__ import annotations
import argparse, hashlib, json, os, sqlite3, stat, tempfile, zipfile
from datetime import datetime, timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
VERSION='2.0.0-rc.1'
SKIP_DIRS={'.git','node_modules','target','.dev-state','.qa','__pycache__','.pytest_cache','.mypy_cache','.ruff_cache','.venv','venv','.dart_tool','.gradle','.cache','.idea','ephemeral','.plugin_symlinks','private-data','dati-riservati'}
SKIP_PREFIXES={'dist/native','clients/native/flutter/build','artifacts'}
SQL_FIXTURES={'infra/relay-engine/db_v2.sqlite3'}
REQUIRED={'Cargo.toml','Cargo.lock','README.md','LICENSE','NOTICE','infra/deploy/Dockerfile','infra/deploy/compose.yaml','infra/deploy/.env.example','infra/server/src/main.rs','infra/control/src/lib.rs','infra/control/src/auth.rs','infra/control/src/events.rs','smartassist/core/src/lib.rs','smartassist/core/src/migration.rs','smartassist/core/schema/easyfatt-xml.xsd','smartassist/workspace/index.html','smartassist/workspace/workspace.js','smartassist/portal/dist/index.html','smartassist/portal/package-lock.json','clients/native/Cargo.toml','clients/native/src/main.rs','clients/native/src/birdesk_events.rs','clients/native/libs/hbb_common/src/lib.rs','infra/relay-engine/Cargo.toml','infra/relay-engine/src/birdesk_authz.rs','infra/relay-engine/libs/hbb_common/src/lib.rs','infra/relay-engine/db_v2.sqlite3','clients/policy/PLATFORM_MATRIX.md','branding/birdesk-wordmark.svg'}
def excluded(relative:Path,directory=False):
    n=relative.name;p=relative.as_posix()
    if any(part in SKIP_DIRS for part in relative.parts):return True
    if any(p==x or p.startswith(x+'/') for x in SKIP_PREFIXES):return True
    if directory:return False
    if n in {'SOURCE_MANIFEST.json','.DS_Store','credentials.json','id_ed25519','secret_key.txt','birdesk-release.key'} or n.endswith(('.pyc','.pyo','.log','.part','.pfx','.p12','.key','.env')):return True
    if n.startswith('.env') and n not in {'.env.example','.env.sample','.env.template'}:return True
    if ('.sqlite' in n or n.endswith(('.db','.db-wal','.db-shm'))) and p not in SQL_FIXTURES:return True
    return False
def files():
    for directory,children,names in os.walk(ROOT,followlinks=False):
        relative=Path(directory).relative_to(ROOT)
        children[:]=sorted(c for c in children if not excluded(relative/c,True))
        for c in children:
            if (Path(directory)/c).is_symlink():raise ValueError('Materialize directory symlink before packaging: '+str(relative/c))
        for n in sorted(names):
            p=Path(directory)/n;rel=p.relative_to(ROOT)
            if excluded(rel):continue
            if p.is_symlink():
                target=p.resolve(strict=True)
                if not target.is_relative_to(ROOT) or excluded(target.relative_to(ROOT)):raise ValueError('Unsafe source link')
            if p.is_file():yield rel,p

def zinfo(name,mode=0o644):
    z=zipfile.ZipInfo(name,date_time=(2026,12,3,0,0,0));z.create_system=3;z.external_attr=(stat.S_IFREG|mode)<<16;z.compress_type=zipfile.ZIP_DEFLATED;return z

def verify(path):
    with zipfile.ZipFile(path) as a:
        bad=a.testzip()
        if bad:raise ValueError('CRC failed: '+bad)
        names=a.namelist()
        if len(set(names))!=len(names) or any(Path(n).is_absolute() or '..' in Path(n).parts or '\\' in n for n in names):raise ValueError('Unsafe archive paths')
        manifest=json.loads(a.read('birdesk/SOURCE_MANIFEST.json'))
        rows=manifest['files']
        if {r['path'] for r in rows}|{'birdesk/SOURCE_MANIFEST.json'}!=set(names):raise ValueError('Unmanifested archive content')
        for r in rows:
            b=a.read(r['path'])
            if len(b)!=r['size_bytes'] or hashlib.sha256(b).hexdigest()!=r['sha256']:raise ValueError('Hash mismatch: '+r['path'])
        if not {'birdesk/'+p for p in REQUIRED}.issubset(names):raise ValueError('Missing required sources')
        if any(n.startswith('birdesk/dati-riservati/') for n in names):raise ValueError('Private data must be outside repository')
        return {'files':len(names),'uncompressed_bytes':sum(x.file_size for x in a.infolist()),'crc_verified':True,'manifest_verified':True,'private_input_files':manifest['private_input_files']}

def package(output,primary=None,snapshot=None):
    output=output.resolve()
    if output.is_relative_to(ROOT):raise ValueError('Write output outside repository')
    entries=list(files());missing=REQUIRED-{r.as_posix() for r,_ in entries}
    if missing:raise ValueError('Missing required files: '+', '.join(sorted(missing)))
    with sqlite3.connect('file:'+str(ROOT/'infra/relay-engine/db_v2.sqlite3')+'?mode=ro',uri=True) as db:
        for table in ('user','session','peer'):
            if db.execute('SELECT COUNT(*) FROM "'+table+'"').fetchone()[0]:raise ValueError('SQLx fixture contains runtime data')
    private=[]
    for source,name in [(primary,'smartassist-originale.db'),(snapshot,'smartassist-snapshot.db')]:
        if source is None:continue
        source=source.resolve(strict=True)
        with sqlite3.connect('file:'+str(source)+'?mode=ro',uri=True) as db:
            if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Input database integrity failed')
            counts={t:db.execute('SELECT COUNT(*) FROM "'+t+'"').fetchone()[0] for t in ('customers','repairs','shop_config')}
        private.append((source,name,counts))
    output.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(prefix='.birdesk-bundle-',suffix='.part',dir=output.parent);os.close(fd);tmp=Path(tmp);rows=[]
    def add(a,name,b,mode=0o644):
        a.writestr(zinfo(name,mode),b);rows.append({'path':name,'size_bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()})
    try:
        with zipfile.ZipFile(tmp,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=7,allowZip64=True) as a:
            for rel,p in entries:add(a,'birdesk/'+rel.as_posix(),p.read_bytes(),0o755 if p.stat().st_mode&0o111 else 0o644)
            for p,name,_ in private:add(a,'dati-riservati/'+name,p.read_bytes(),0o600)
            if private:
                add(a,'dati-riservati/LEGGIMI.txt',('DATI REALI BISPED — RISERVATI\n\nQuesti database sono copie byte-per-byte degli originali forniti e sono fuori dal repository birdesk/. Non commetterli in Git, non pubblicarli, non montarli nel portale pubblico. Contengono dati personali e i campi legacy originali, compresi eventuali PIN/password.\n\nI due file hanno gli stessi dati logici; usare smartassist-originale.db per importazione. Il monolite crea una copia migrata, cifra i PIN strutturati e verifica la conservazione di ogni colonna.\n\nVedere birdesk/docs/DEPLOYMENT.md. Conservare il presente archivio in uno spazio riservato. Le chiavi di prova e i database operativi temporanei NON sono inclusi.\n').encode(),0o600)
            add(a,'LEGGIMI_PRIMA.txt',('birdesk + SmartAssist — sorgenti 2.0.0-rc.1\n\nIl monorepo è in birdesk/. Iniziare da README.md e docs/ARCHITECTURE.md. Backend Rust unico, frontend incorporati, sorgenti client Lite e Technician. Non contiene installer Windows firmati.\n'+('\nLa cartella dati-riservati/ contiene i database BISPED originali per una migrazione locale verificata; non appartiene al repository da caricare su GitHub.\n' if private else '')).encode())
            manifest={'schema':2,'product':'birdesk — bisped remote desktop + SmartAssist','version':VERSION,'generated_at':datetime.now(timezone.utc).isoformat(),'source_file_count':len(entries),'private_input_files':[{'path':'dati-riservati/'+n,'counts':c} for _,n,c in private],'files':rows,'excluded':'Git internals, dependency/build caches, operational databases, secrets, signing keys and QA fixtures. Original private SmartAssist inputs are included only when explicitly passed and kept outside birdesk/.','manifest_self_hash':'Archive SHA256 covers this manifest; no recursive self-hash.'}
            a.writestr(zinfo('birdesk/SOURCE_MANIFEST.json'),json.dumps(manifest,ensure_ascii=False,indent=2).encode()+b'\n')
        result=verify(tmp);os.replace(tmp,output)
        return {'archive':str(output),'size_bytes':output.stat().st_size,'sha256':hashlib.sha256(output.read_bytes()).hexdigest(),**result}
    finally:tmp.unlink(missing_ok=True)
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',type=Path,default=ROOT.parent/f'birdesk_smartassist_source_v{VERSION}.zip');p.add_argument('--verify',type=Path);p.add_argument('--private-smartassist',type=Path);p.add_argument('--private-snapshot',type=Path);args=p.parse_args()
    print(json.dumps(verify(args.verify) if args.verify else package(args.output,args.private_smartassist,args.private_snapshot),indent=2))
if __name__=='__main__':main()
