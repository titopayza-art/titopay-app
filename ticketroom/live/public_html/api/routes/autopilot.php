<?php
// /api/admin/autopilot: routine admin work done by rule, with no AI (lib/autopilot.php).
// Settings are saved with PUT /api/admin/settings/autopilot (admins only).

route('GET', '/api/admin/autopilot', function () {
    adm_any();
    return autopilot_status();
});
// Run it now instead of waiting for the next 10-minute round.
route('POST', '/api/admin/autopilot/run', function () {
    $u = adm_admin();
    limit('autopilotrun', 30, 3600, $u['id']);
    $r = autopilot_run(true);
    if (!$r['ran']) throw conflict($r['reason'], 'autopilot_not_run');
    audit('autopilot.run_by_admin', ['actor' => $u, 'details' => ['done' => $r['done']]]);
    return $r + ['status' => autopilot_status()];
});
