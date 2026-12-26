# Capacity: what was measured, and what it means

Measured on 10 December 2026 with synthetic data from 10 000 to 2 000 000
bookings, on SQLite (the default) and on MySQL (MariaDB 10.11). The full
tables follow this summary; every number below comes from them.

The slow pages found then were fixed on 25 December 2026 and measured again
at 2 000 000 bookings: see "Speed fixes" below. The other tables are from
before those fixes.

## Read this first

- **This is a test machine, not your server.** 4 CPU cores, 16 GB memory,
  nginx with PHP-FPM 8.3 (24 workers). The load generator ran on the same
  4 cores, which lowers every crowd result. Your server will give different
  numbers, higher or lower. Nothing here is a promise about the live site.
- **Synthetic data.** Customers, organisers, events, ticket types, bookings
  and tickets. No payment records, ledger entries, payouts or past gate scans,
  so pages that read those were timed on near-empty tables.
- **The catalogue grows with the bookings**: one event per 50 bookings, half
  of them still ahead. At 1 million bookings that is 10 000 events on sale at
  once, at 2 million 20 000: far more than a real listing. Browsing results at
  those sizes are therefore pessimistic.
- **Crowds without pauses** ask again the moment they get an answer. That is
  far harder than real people; the rows "pausing 10s" are closer to real use.
- **MySQL** ran with a 4 GB InnoDB buffer pool (set for this test machine).

## In plain words

**On one machine, SQLite was faster than MySQL at every size.** MySQL gave
the same correct results (no overselling, every ticket in exactly once) but
slower answers, because each database call goes to a separate server process.
Moving to MySQL is for running more than one web server, not for speed on one.

**Correct at every size tested, on both databases:**

- No overselling: 1 000 buyers for 300 places always gave exactly 300 tickets.
- Gate scanning: 200 scanners at once, every ticket admitted exactly once and
  every second scan refused. About 580 to 595 scans a second on SQLite, about
  290 to 350 on MySQL.

**Speed that holds up as the data grows:**

- Booking rush with 200 buyers at once: about 200 to 220 bookings a second on
  SQLite at every size; about 60 to 70 on MySQL at 10 000 and 100 000, and 73
  at 1 million when run on its own.
- The event page, an organiser's event and order list, and live check-ins
  stay under about 20 ms for one person, on both databases.

**Slows down as the data grows (and needs work before that size):**

| Page | 100 000 bookings | 1 000 000 | 2 000 000 |
| --- | ---: | ---: | ---: |
| Admin overview | 2.5 s | fails: stopped by PHP's 30 s limit | fails: stopped by PHP's 30 s limit |
| Admin: find an order by reference | 0.2 s | 2.5 s | 5.9 s |
| Admin dashboard | 0.1 s | 0.9 s | 1.8 s |
| Organiser analytics, very large event | 0.2 s | 1.7 s | 3.4 s |
| Organiser attendees, very large event | 31 ms | 0.24 s | 0.47 s |

(SQLite, P95, one person at a time. The "very large event" holds 2% of all
bookings: 20 000 bookings and 100 000 tickets at 1 million. On MySQL the same
pages were slower: the admin overview took 4.9 s at 100 000, 55 s at 1 million
and failed at 2 million; order search 3.7 s and 7.9 s at 1 and 2 million.)

**"My tickets" for a customer with about 1 000 tickets** took 0.14 to 0.15 s
on SQLite and about 0.7 s on MySQL at every size: it makes a few database calls
per ticket. A customer with a handful of tickets will not notice.

**Browsing (SQLite):** the server answered about 570 to 590 page views a
second with 1 000 events on sale (100 000 bookings), about 200 with 10 000
on sale (1 million) and about 110 with 20 000 on sale (2 million). With 2 000
visitors pausing 10 seconds between pages, P95 was 9.9 s at 1 million and
22 s at 2 million: overloaded on this machine with that catalogue size.
On MySQL browsing was slower still (about 320 to 340 page views a second at
100 000, about 46 at 1 million, about 25 at 2 million), and with the paced
crowds at 1 and 2 million the slowest 5% of pages reached the 60-second limit.

**After an overload, MySQL recovers slowly.** PHP's 30-second limit does not
count time spent waiting for the database, so PHP workers stay busy with slow
queries after the visitors have gone. The booking rush that ran straight after
the 5 000-visitor browse test at 1 and 2 million therefore stalled; it is shown
in the tables, with a clean rerun of the rush on its own at 1 million.

## Speed fixes, measured again on 25 December 2026

The six slow parts listed in December were fixed and measured again at
2 000 000 bookings on SQLite, on the same kind of 4-core test machine
(P95, one person at a time, limiter off):

| Page | December | Now |
| --- | ---: | ---: |
| Admin overview | failed (30 s limit) | 5.6 ms (worked out by the cron job) |
| Admin: find an order by reference | 5 934 ms | 5.2 ms |
| Admin dashboard | 1 818 ms | 474 ms |
| Organiser analytics, very large event | 3 353 ms | 573 ms |
| Public event list | 86 ms | 11.5 ms |
| Customer: my tickets (about 1 000 tickets) | 150 ms | 97 ms |
| Admin: customers list, find a customer by email, orders list | not timed | 5 to 8 ms |
| Customer sign in (60 different accounts) | not timed | 72.5 ms |

Crowds at 2 000 000 bookings (production limits on): 200 visitors browsing
got 620 pages a second with every answer 200 OK (December: about 110), and
2 000 visitors pausing 10 seconds got P95 18 ms (December: 22 s). Booking
rush with 200 buyers: 191.7 bookings a second (December: 222.7). Gate: 200
scanners, 475 scans a second, every ticket in exactly once (December: 594).
The rush and gate were each run once; the lower numbers were not re-run to
tell machine noise from the cost of the new indexes.

What changed: indexes on booking and sign-up dates and on ticket types; the
Overview reads the period twice instead of a dozen times, and on a big site
the cron job keeps a copy (every 5 minutes for 7 and 30 days, every 30 for
90 days and a year; the page says what time its figures are from); exact
order reference and email searches are tried before the wide search; the
public event list is kept for 30 seconds when it takes 50 ms or more; My
tickets reads transfers, resale and refunds once per person; on MySQL a web
request's statement stops after 25 seconds.

Still slow at 2 000 000 bookings: attendees of one very large event, about
0.5 s. (The partial customer search is fixed, below.)

## 10 million customer accounts, measured on 26 December 2026

SQLite, 10 000 000 customer accounts with 100 000 bookings, 500 003 tickets,
1 000 organisers and 2 000 events (a 7.4 GB database, loaded in 531 s).
Same kind of 4-core test machine, nginx with 24 PHP-FPM workers, limiter
off, one person at a time, 100 requests per page (60 for sign in, 30 for
sign up):

| Page | P50 | P95 | P99 |
| --- | ---: | ---: | ---: |
| Customer sign in (60 different accounts) | 72.4 ms | 77.7 ms | 83.2 ms |
| Customer sign up (30 new accounts) | 82.8 ms | 92.6 ms | 92.8 ms |
| Admin: customers list | 8.8 ms | 11.5 ms | 12.8 ms |
| Admin: find a customer by email | 6.5 ms | 7.4 ms | 7.9 ms |
| Admin: find a customer (start of a name) | 9.5 ms | 12.2 ms | 14.8 ms |
| Admin: find a customer by surname | 7.5 ms | 9.5 ms | 11.6 ms |
| Admin: a search that matches nobody | 7.2 ms | 8.4 ms | 8.7 ms |
| Admin: dashboard | 31.9 ms | 36.3 ms | 43.7 ms |
| Admin: orders list | 9.4 ms | 11.1 ms | 13.3 ms |
| Public event list | 12.1 ms | 16.7 ms | 18.2 ms |
| Customer: my tickets (about 200 bookings) | 71.5 ms | 78.6 ms | 92.1 ms |
| Organiser: large event analytics | 38.3 ms | 41.6 ms | 46.0 ms |

Gate at the same size: 200 scanners, 424 scans a second, every one of 1 000
tickets in exactly once and every second scan refused.

The admin Overview took about 1.5 s (P95 1 597 ms) at this size, below the
old 2 s point where its kept copy starts. That point is now 1 s, and the
Overview measured 7 to 9 ms for 30, 90 and 365 days (figures up to 5 or 30
minutes old, with the time shown); 7 days is still worked out each time,
about 0.47 s.

Customer search now uses indexes on the start of the name, the surname, the
email and the mobile number (082... and +27... both work), on SQLite and
MySQL. Part of a word in the middle of a name is still found on sites up to
200 000 accounts; above that the search says to try the start of a word or
the whole email, and answers in under 15 ms.

**Not measured:** MySQL timings after the December speed fixes (all 579
tests pass on MySQL, but the pages were not timed there at scale), 10
million accounts together with millions of bookings, PostgreSQL (not
supported), and more than one web server. Nothing here shows global scale.

## Copying the database between SQLite and MySQL (api/migrate-db.php)

Measured on 20 December 2026 on the same kind of test machine, with the same
synthetic data (no payment or ledger records). Each time includes the full
check that every row and value matches; every run matched.

| Bookings | Rows (120 tables) | SQLite file | On MySQL | SQLite to MySQL | MySQL back to SQLite | Tool memory |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 000 | 757 118 | 442 MB | 686 MB | 37 s | 23 s | 16 to 18 MB |
| 1 000 000 | 7 570 118 | 4.4 GB | 8.2 GB | 366 s (6.1 min) | 996 s (16.6 min) | 16 to 18 MB |

- SQLite to MySQL grew in step with the data (10 times the rows, 10 times
  the time). The tool's memory stayed the same at both sizes.
- MySQL back to SQLite grew faster than the data (10 times the rows, 43
  times the time). Not investigated; it is the way back, not the way forward.
- Sales must be paused while copying: anything written after the copy starts
  is not in it. Not yet run on the live server or on real data.

## Own maps with a full South Africa map file

- File: South Africa, Lesotho and Eswatini, zoom 0 to 14, 495 MB, made with
  the command in docs/INTEGRATIONS.md from the Protomaps build of 10 December
  2026.
- Served by **Apache 2.4 with PHP 8.3** using the zip's own `.htaccess`. Only
  the two force-https lines were left out, because the test ran on plain
  http://localhost and they send every request to the live domain.
- All 8 own-maps tests passed: admin Maps, the venue search from the place
  list, the pin map, the event map with directions, the home page map.
- The browser read the map file in 26 small parts, 0.7 MB in total, across
  those four map views. It never downloaded the whole file.
- The place list (api/data/places-za.sqlite) is refused to the public (403).

## Still not verified

- **Your live server**: none of the above ran on it.
- **Live Google Maps and AI providers**: the key form was declined, so no
  live call was made. Use the "Test connection" buttons in the admin portal
  on the live site (Maps, and AI for Gemini).

---

## Full results

Measured on 2026-12-10 in a test container: 4 CPU cores (Intel(R) Xeon(R) Processor @ 2.10GHz), 16 GB memory, Linux. Web server nginx with PHP-FPM 8.3 (24 workers), the production layout. The load generator ran on the same machine and shares its 4 cores. All data is synthetic (dev/capacity/gen.php); no live site, payment or person was involved.

The test data has customers, organisers, events, ticket types, bookings (paid, 1 in 20 refunded) and tickets. Bookings are spread over the 60 days before each event; half the events are past and half ahead. It has no payment records, ledger entries, payouts or past gate scans, so the pages that read those were timed on near-empty tables.

### SQLite (the default)

#### Data
| Run | Bookings | Tickets | Customers | Organisers | Events | Made in | On disk |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sqlite-10000 | 10 000 | 50 003 | 5 000 | 100 | 200 | 1 s | 45 MB |
| sqlite-100000 | 100 000 | 500 003 | 50 000 | 1 000 | 2 000 | 17 s | 436 MB |
| sqlite-1000000 | 1 000 000 | 5 000 003 | 500 000 | 10 000 | 20 000 | 238 s | 4.3 GB |
| sqlite-2000000 | 2 000 000 | 10 000 001 | 1 000 000 | 20 000 | 40 000 | 526 s | 8.7 GB |

#### Page timings, one person at a time (P95 / P99)
100 requests each, one after another (or as many as fit in 60 seconds), with the per-address limiter off so only the server is timed.

| Page | 10 000 bookings | 100 000 bookings | 1 000 000 bookings | 2 000 000 bookings |
| --- | ---: | ---: | ---: | ---: |
| public: event list | 16 ms / 35 ms | 15 ms / 16 ms | 47 ms / 175 ms | 86 ms / 104 ms |
| public: event page | 7 ms / 13 ms | 8 ms / 10 ms | 7 ms / 11 ms | 8 ms / 12 ms |
| customer: my tickets (about 200 bookings) | 139 ms / 151 ms | 138 ms / 177 ms | 140 ms / 149 ms | 150 ms / 192 ms |
| organiser: dashboard | 11 ms / 12 ms | 18 ms / 22 ms | 114 ms / 133 ms | 209 ms / 225 ms |
| organiser: large event | 9 ms / 26 ms | 6 ms / 8 ms | 7 ms / 9 ms | 6 ms / 7 ms |
| organiser: large event orders | 12 ms / 13 ms | 11 ms / 13 ms | 12 ms / 16 ms | 12 ms / 13 ms |
| organiser: large event attendees | 13 ms / 19 ms | 31 ms / 33 ms | 240 ms / 264 ms | 474 ms / 510 ms |
| organiser: large event analytics | 34 ms / 35 ms | 191 ms / 200 ms | 1 706 ms / 1 706 ms (37 tries) | 3 353 ms / 3 353 ms (19 tries) |
| organiser: live check-ins | 7 ms / 9 ms | 6 ms / 7 ms | 7 ms / 11 ms | 6 ms / 7 ms |
| admin: dashboard | 22 ms / 26 ms | 108 ms / 115 ms | 913 ms / 952 ms (69 tries) | 1 818 ms / 1 852 ms (35 tries) |
| admin: overview | 172 ms / 176 ms | 2 451 ms / 2 459 ms (27 tries) | 30 940 ms / 30 940 ms (2 tries) (errors) | 31 564 ms / 31 564 ms (2 tries) (errors) |
| admin: find an order by reference | 21 ms / 23 ms | 191 ms / 201 ms | 2 491 ms / 2 498 ms (25 tries) | 5 934 ms / 5 934 ms (11 tries) |
| admin: find a customer | 12 ms / 14 ms | 73 ms / 87 ms | 631 ms / 691 ms | 1 271 ms / 1 297 ms (51 tries) |

#### Gate: 200 scanners at once
| Run | Scans | Scans a second | P95 | P99 | Admitted | Second scan refused | Exactly once |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sqlite-10000 | 800 | 593 | 367 ms | 479 ms | 800 | 200 | yes |
| sqlite-100000 | 1 000 | 588 | 382 ms | 466 ms | 1 000 | 200 | yes |
| sqlite-1000000 | 1 000 | 582 | 381 ms | 520 ms | 1 000 | 200 | yes |
| sqlite-2000000 | 1 000 | 594 | 399 ms | 502 ms | 1 000 | 200 | yes |

#### Crowds (each visitor has its own address; production limits on)
Without pauses each visitor asks again the moment it has an answer, far harder than real people. Rows with pauses are closer to real browsing.

| Run | Test | At once | Requests a second | P95 | P99 | Answers | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sqlite-10000 | browse | 200 | 638 | 362 ms | 537 ms | 13 018 ok |  |
| sqlite-10000 | browse | 1 000 | 667 | 1 725 ms | 1 875 ms | 14 600 ok |  |
| sqlite-10000 | browse | 5 000 | 2 867 | 8 158 ms | 9 635 ms | 16 102 ok, 67 280 failed (502: 67 280) |  |
| sqlite-10000 | booking rush | 200 | 407 | 685 ms | 1 302 ms | 12 762 ok | 203.2 bookings a second |
| sqlite-10000 | booking rush | 500 | 270 | 3 036 ms | 3 345 ms | 9 142 ok | 135.2 bookings a second |
| sqlite-10000 | oversell 1000 buyers for 300 tickets | 500 | 413 | 2 377 ms | 2 442 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| sqlite-100000 | browse | 200 | 570 | 439 ms | 686 ms | 11 588 ok |  |
| sqlite-100000 | browse | 1 000 | 589 | 2 179 ms | 2 244 ms | 13 142 ok |  |
| sqlite-100000 | browse | 5 000 | 3 218 | 8 900 ms | 12 011 ms | 14 308 ok, 79 912 failed (502: 79 912) |  |
| sqlite-100000 | booking rush | 200 | 414 | 688 ms | 1 300 ms | 13 014 ok | 207.2 bookings a second |
| sqlite-100000 | booking rush | 500 | 274 | 2 855 ms | 3 209 ms | 9 248 ok | 136.8 bookings a second |
| sqlite-100000 | oversell 1000 buyers for 300 tickets | 500 | 424 | 2 485 ms | 2 545 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| sqlite-1000000 | browse | 200 | 197 | 1 540 ms | 1 827 ms | 4 214 ok |  |
| sqlite-1000000 | browse | 1 000 | 206 | 8 108 ms | 8 389 ms | 5 984 ok |  |
| sqlite-1000000 | browse | 5 000 | 2 043 | 19 650 ms | 37 919 ms | 8 849 ok, 100 139 failed (502: 100 139) |  |
| sqlite-1000000 | booking rush | 200 | 416 | 652 ms | 1 282 ms | 12 996 ok | 208.3 bookings a second |
| sqlite-1000000 | booking rush | 500 | 284 | 2 748 ms | 3 175 ms | 9 728 ok | 142.2 bookings a second |
| sqlite-1000000 | oversell 1000 buyers for 300 tickets | 500 | 438 | 2 515 ms | 2 571 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| sqlite-1000000 | browse pausing 10s | 2 000 | 165 | 9 883 ms | 10 838 ms | 12 264 ok |  |
| sqlite-1000000 | browse pausing 10s | 5 000 | 234 | 29 071 ms | 31 344 ms | 15 412 ok, 3 918 failed (502: 3 918) |  |
| sqlite-2000000 | browse | 200 | 110 | 2 964 ms | 3 493 ms | 2 316 ok |  |
| sqlite-2000000 | browse | 1 000 | 116 | 15 233 ms | 15 895 ms | 3 992 ok |  |
| sqlite-2000000 | browse | 5 000 | 1 413 | 27 017 ms | 60 124 ms | 6 182 ok, 109 142 failed (502: 107 604, 504: 1 538) |  |
| sqlite-2000000 | booking rush | 200 | 446 | 633 ms | 1 259 ms | 13 896 ok | 222.7 bookings a second |
| sqlite-2000000 | booking rush | 500 | 302 | 2 550 ms | 2 932 ms | 10 106 ok | 150.8 bookings a second |
| sqlite-2000000 | oversell 1000 buyers for 300 tickets | 500 | 446 | 2 360 ms | 2 421 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| sqlite-2000000 | browse pausing 10s | 2 000 | 114 | 22 063 ms | 23 944 ms | 9 006 ok |  |
| sqlite-2000000 | browse pausing 10s | 5 000 | 175 | 57 808 ms | 60 001 ms | 9 878 ok, 8 244 failed (502: 7 818, 504: 426) |  |

### MySQL / MariaDB

#### Data
| Run | Bookings | Tickets | Customers | Organisers | Events | Made in | On disk |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mysql-10000 | 10 000 | 50 003 | 5 000 | 100 | 200 | 2 s | 108 MB |
| mysql-100000 | 100 000 | 500 003 | 50 000 | 1 000 | 2 000 | 28 s | 875 MB |
| mysql-1000000 | 1 000 000 | 5 000 003 | 500 000 | 10 000 | 20 000 | 342 s | 8470 MB |
| mysql-2000000 | 2 000 000 | 10 000 001 | 1 000 000 | 20 000 | 40 000 | 726 s | 16825 MB |

#### Page timings, one person at a time (P95 / P99)
100 requests each, one after another (or as many as fit in 60 seconds), with the per-address limiter off so only the server is timed.

| Page | 10 000 bookings | 100 000 bookings | 1 000 000 bookings | 2 000 000 bookings |
| --- | ---: | ---: | ---: | ---: |
| public: event list | 13 ms / 17 ms | 28 ms / 30 ms | 142 ms / 341 ms | 290 ms / 624 ms |
| public: event page | 7 ms / 7 ms | 9 ms / 10 ms | 7 ms / 8 ms | 6 ms / 7 ms |
| customer: my tickets (about 200 bookings) | 729 ms / 745 ms (91 tries) | 753 ms / 786 ms (87 tries) | 704 ms / 731 ms (90 tries) | 655 ms / 697 ms (95 tries) |
| organiser: dashboard | 13 ms / 14 ms | 35 ms / 39 ms | 240 ms / 258 ms | 424 ms / 457 ms |
| organiser: large event | 6 ms / 7 ms | 8 ms / 10 ms | 7 ms / 7 ms | 6 ms / 7 ms |
| organiser: large event orders | 13 ms / 16 ms | 19 ms / 31 ms | 14 ms / 17 ms | 13 ms / 14 ms |
| organiser: large event attendees | 15 ms / 18 ms | 74 ms / 75 ms | 491 ms / 505 ms | 975 ms / 1 005 ms (66 tries) |
| organiser: large event analytics | 21 ms / 27 ms | 115 ms / 118 ms | 714 ms / 754 ms (90 tries) | 1 376 ms / 1 388 ms (47 tries) |
| organiser: live check-ins | 7 ms / 8 ms | 8 ms / 9 ms | 6 ms / 9 ms | 6 ms / 6 ms |
| admin: dashboard | 41 ms / 45 ms | 298 ms / 308 ms | 1 652 ms / 1 695 ms (38 tries) | 3 391 ms / 3 391 ms (20 tries) |
| admin: overview | 381 ms / 399 ms | 4 873 ms / 4 873 ms (14 tries) | 55 254 ms / 55 254 ms (2 tries) | 60 058 ms / 60 058 ms (1 tries) (errors) |
| admin: find an order by reference | 32 ms / 38 ms | 325 ms / 345 ms | 3 703 ms / 3 703 ms (17 tries) | 7 931 ms / 7 931 ms (8 tries) |
| admin: find a customer | 29 ms / 33 ms | 264 ms / 358 ms | 2 258 ms / 2 332 ms (28 tries) | 4 543 ms / 4 543 ms (14 tries) |

#### Gate: 200 scanners at once
| Run | Scans | Scans a second | P95 | P99 | Admitted | Second scan refused | Exactly once |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mysql-10000 | 800 | 310 | 645 ms | 659 ms | 800 | 200 | yes |
| mysql-100000 | 1 000 | 289 | 727 ms | 735 ms | 1 000 | 200 | yes |
| mysql-1000000 | 1 000 | 300 | 693 ms | 723 ms | 1 000 | 200 | yes |
| mysql-2000000 | 1 000 | 346 | 612 ms | 637 ms | 1 000 | 200 | yes |

#### Crowds (each visitor has its own address; production limits on)
Without pauses each visitor asks again the moment it has an answer, far harder than real people. Rows with pauses are closer to real browsing.

| Run | Test | At once | Requests a second | P95 | P99 | Answers | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mysql-10000 | browse | 200 | 575 | 443 ms | 810 ms | 11 692 ok |  |
| mysql-10000 | browse | 1 000 | 642 | 1 913 ms | 1 962 ms | 14 000 ok |  |
| mysql-10000 | browse | 5 000 | 2 340 | 8 138 ms | 9 813 ms | 16 543 ok, 51 767 failed (502: 51 767) |  |
| mysql-10000 | booking rush | 200 | 137 | 2 507 ms | 2 873 ms | 4 616 ok | 68.7 bookings a second |
| mysql-10000 | booking rush | 500 | 100 | 8 886 ms | 9 986 ms | 4 114 ok | 50 bookings a second |
| mysql-10000 | oversell 1000 buyers for 300 tickets | 500 | 197 | 7 616 ms | 7 849 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| mysql-100000 | browse | 200 | 339 | 852 ms | 1 165 ms | 7 028 ok |  |
| mysql-100000 | browse | 1 000 | 323 | 4 736 ms | 5 268 ms | 8 000 ok |  |
| mysql-100000 | browse | 5 000 | 2 811 | 13 596 ms | 21 711 ms | 9 359 ok, 85 173 failed (502: 85 173) |  |
| mysql-100000 | booking rush | 200 | 117 | 3 018 ms | 3 454 ms | 3 996 ok | 58.6 bookings a second |
| mysql-100000 | booking rush | 500 | 89 | 9 894 ms | 11 227 ms | 3 764 ok | 44.6 bookings a second |
| mysql-100000 | oversell 1000 buyers for 300 tickets | 500 | 181 | 8 264 ms | 8 534 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| mysql-1000000 | browse | 200 | 46 | 7 700 ms | 9 384 ms | 1 136 ok |  |
| mysql-1000000 | browse | 1 000 | 47 | 39 302 ms | 41 371 ms | 2 000 ok |  |
| mysql-1000000 | browse | 5 000 | 777 | 11 333 ms | 60 890 ms | 1 321 ok, 107 491 failed (502: 103 182, 504: 4 309) |  |
| mysql-1000000 | booking rush | 200 | 9 | 43 017 ms | 43 026 ms | 400 ok | 4.4 bookings a second |
| mysql-1000000 | booking rush | 500 | 124 | 7 452 ms | 9 490 ms | 5 038 ok | 61.9 bookings a second |
| mysql-1000000 | oversell 1000 buyers for 300 tickets | 500 | 213 | 6 827 ms | 7 037 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| mysql-1000000 | booking rush (run alone) | 200 | 145 | 2 333 ms | 2 717 ms | 4 862 ok | 72.6 bookings a second |
| mysql-1000000 | booking rush (run alone) | 500 | 98 | 9 533 ms | 11 002 ms | 4 150 ok | 48.9 bookings a second |
| mysql-1000000 | browse pausing 10s | 2 000 | 48 | 60 001 ms | 60 004 ms | 3 594 ok, 652 failed (504: 652) |  |
| mysql-1000000 | browse pausing 10s | 5 000 | 100 | 60 002 ms | 60 005 ms | 1 585 ok, 16 497 failed (502: 11 413, 504: 5 084) |  |
| mysql-2000000 | browse | 200 | 24 | 14 969 ms | 17 218 ms | 760 ok |  |
| mysql-2000000 | browse | 1 000 | 26 | 60 186 ms | 60 195 ms | 1 587 ok, 413 failed (504: 413) |  |
| mysql-2000000 | browse | 5 000 | 879 | 799 ms | 60 949 ms | 741 ok, 122 277 failed (502: 118 045, 504: 4 232) |  |
| mysql-2000000 | booking rush | 200 | 3 | 60 149 ms | 60 154 ms | 0 ok, 400 failed (504: 400) | 0 bookings a second |
| mysql-2000000 | booking rush | 500 | 15 | 59 486 ms | 59 507 ms | 1 000 ok | 10.7 bookings a second |
| mysql-2000000 | oversell 1000 buyers for 300 tickets | 500 | 318 | 4 120 ms | 4 293 ms | 2 000 ok | 300 tickets for 300 on sale, 0 left |
| mysql-2000000 | browse pausing 10s | 2 000 | 26 | 60 004 ms | 60 010 ms | 883 ok, 3 175 failed (504: 3 175) |  |
| mysql-2000000 | browse pausing 10s | 5 000 | 101 | 60 002 ms | 60 005 ms | 784 ok, 17 348 failed (502: 12 704, 504: 4 644) |  |

