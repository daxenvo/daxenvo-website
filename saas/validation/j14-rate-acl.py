"""Run only with an isolated PostgreSQL 17.12 single-user cluster. No TCP, passwords or project DSN."""
import os
from pathlib import Path
import subprocess
import tempfile

bin_dir = Path(os.environ["PG_BIN"])
migration = (Path(__file__).resolve().parents[1] / "supabase/migrations/012_http_rate_limits.sql").read_text()
assert "17.12" in subprocess.check_output([bin_dir / "postgres", "--version"], text=True)

with tempfile.TemporaryDirectory() as tmp:
    data = Path(tmp) / "data"
    subprocess.run([bin_dir / "initdb", "-D", data, "-U", "fixture", "--auth-local=peer",
                    "--auth-host=reject"], check=True, stdout=subprocess.DEVNULL)

    def run(*commands):
        # Backend -j accepts multiline commands ending in semicolon and a blank line.
        script = "\n\n".join("\n".join(line for line in cmd.splitlines() if line.strip())
                             for cmd in commands) + "\n\n"
        return subprocess.run([bin_dir / "postgres", "--single", "-j", "-D", data, "postgres"],
                              input=script, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              check=True, text=True).stdout

    setup = run("""create role anon; create role authenticated; create role service_role bypassrls;
        create role authenticator noinherit; grant anon, authenticated, service_role to authenticator;
        create role fixture_reader; grant fixture_reader to authenticated with inherit false, set true;
        create role operator createrole inherit bypassrls; grant create on database postgres to operator;""")
    assert "ERROR:" not in setup, setup
    operator = "set session authorization operator;"
    profile = """do $$begin
      if current_user <> 'operator' or current_setting('is_superuser') <> 'off'
         or current_setting('createrole_self_grant') <> '' then raise exception 'wrong fixture'; end if;
    end$$;"""
    cases = [
        ("grant execute on function daxenvo_rate.admit(text,text,text) to public;", "unexpected function ACL"),
        ("grant daxenvo_rate_runtime to anon;", "unsafe role attributes or membership"),
        ("grant select(operation) on daxenvo_rate.policy to authenticated;", "client or runtime has table access"),
        ("grant select on daxenvo_rate.counter to fixture_reader;", "client or runtime has table access"),
        ("alter table daxenvo_rate.counter disable row level security;", "incorrect table owner or RLS"),
        ("revoke execute on function daxenvo_rate.check_rest() from authenticated;", "incorrect effective EXECUTE"),
    ]
    clean = """select (to_regnamespace('daxenvo_rate') is null and
      to_regrole('daxenvo_rate_runtime') is null and to_regrole('daxenvo_rate_meter') is null) as clean;"""
    for fault, expected in cases:
        damaged = migration.replace("revoke daxenvo_rate_meter from current_user;",
                                    fault + "\nrevoke daxenvo_rate_meter from current_user;")
        output = run(operator, profile, damaged, "commit;", clean)
        assert f"012: {expected}" in output and 'clean = "t"' in output, output
        print("Rollback verified:", expected)
    output = run(operator, profile, migration)
    assert "ERROR:" not in output and "WARNING:" not in output, output

    output = run("set session authorization daxenvo_rate_runtime;",
                 "select daxenvo_rate.admit('write','fixture-user','fixture-tenant')=0 as allowed;",
                 "select has_function_privilege(current_user,'daxenvo_rate.check_rest()','execute') as hook;")
    assert 'allowed = "t"' in output and 'hook = "f"' in output and "ERROR:" not in output, output
    output = run("select count(*)=2 and sum(hits)=2 as persisted from daxenvo_rate.counter;")
    assert 'persisted = "t"' in output, output
    for role in ["anon", "authenticated", "service_role"]:
        output = run(f"set session authorization {role};", """
          select has_function_privilege(current_user,'daxenvo_rate.check_rest()','execute') as hook,
                 has_function_privilege(current_user,'daxenvo_rate.admit(text,text,text)','execute') as admit;""")
        assert 'hook = "t"' in output and 'admit = "f"' in output, output
    print("Non-superuser installation, client ACL matrix, runtime admission and persistent counters verified.")
