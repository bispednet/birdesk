# Client Release Acceptance Evidence (`evidence/`)

Reference acceptance templates for Windows x64 client editions:

- [../clients/policy/windows-lite-acceptance.example.json](../clients/policy/windows-lite-acceptance.example.json)
- [../clients/policy/windows-technician-acceptance.example.json](../clients/policy/windows-technician-acceptance.example.json)

Duplicate the template locally or outside the repository, record test results against the exact compiled SHA-256 and Authenticode signature, and validate with `python clients/policy/verify_release.py <EXE> <ACCEPTANCE_JSON>`. The committed example templates remain in `pending` state and do not certify an untested package.
