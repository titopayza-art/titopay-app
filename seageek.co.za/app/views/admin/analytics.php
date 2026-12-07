<?php
$max = max(1, max(array_column($s['series'], 'views')));
?>
<div class="grid" style="grid-template-columns:repeat(4,minmax(0,1fr))" id="an-kpis">
  <div class="panel"><div class="muted small">Visits today</div><div class="big"><?= (int) $s['today'] ?></div><div class="muted small"><?= (int) $s['today_uniques'] ?> unique</div></div>
  <div class="panel"><div class="muted small">Last 7 days</div><div class="big"><?= (int) $s['week'] ?></div><div class="muted small"><?= (int) $s['week_uniques'] ?> unique</div></div>
  <div class="panel"><div class="muted small">Last 30 days</div><div class="big"><?= (int) $s['month'] ?></div><div class="muted small"><?= (int) $s['month_uniques'] ?> unique</div></div>
  <div class="panel"><div class="muted small">Privacy</div><div class="small">No cookies. IP addresses are never stored. Data kept 90 days.</div></div>
</div>
<div class="panel" style="margin-top:16px">
  <h2>Visits per day, last 30 days</h2>
  <div style="display:flex;align-items:flex-end;gap:4px;height:160px" role="img" aria-label="Daily visits">
    <?php foreach ($s['series'] as $d): $h = max(2, round($d['views'] / $max * 150)); ?>
      <div title="<?= e($d['day']) ?>: <?= (int) $d['views'] ?> visits" style="flex:1;background:var(--accent);opacity:.85;border-radius:3px 3px 0 0;height:<?= (int) $h ?>px"></div>
    <?php endforeach; ?>
  </div>
  <div class="muted small" style="display:flex;justify-content:space-between;margin-top:6px"><span><?= e($s['series'][0]['day']) ?></span><span>today</span></div>
</div>
<div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr);margin-top:16px;align-items:start">
  <div class="panel"><h2>Top pages</h2>
    <?php if (!$s['pages']): ?><p class="muted small">No visits yet.</p><?php else: ?>
    <table><thead><tr><th>Page</th><th>Visits</th></tr></thead><tbody>
    <?php foreach ($s['pages'] as $p): ?><tr><td><?= e($p['path']) ?></td><td><?= (int) $p['views'] ?></td></tr><?php endforeach; ?>
    </tbody></table><?php endif; ?>
  </div>
  <div class="panel"><h2>Where visitors came from</h2>
    <?php if (!$s['referrers']): ?><p class="muted small">No referrals yet. Direct visits are not listed.</p><?php else: ?>
    <table><thead><tr><th>Site</th><th>Visits</th></tr></thead><tbody>
    <?php foreach ($s['referrers'] as $r): ?><tr><td><?= e($r['ref_host']) ?></td><td><?= (int) $r['views'] ?></td></tr><?php endforeach; ?>
    </tbody></table><?php endif; ?>
  </div>
</div>
