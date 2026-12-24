# openuserjs: considered and excluded

Not for publication; see README.md. Only the Markdown re-parse step behind one entry was
reproduced (locally, outside the application); the others come from reading the code.

| Where                                                           | Why it is not an entry                                   |
| --------------------------------------------------------------- | -------------------------------------------------------- |
| openuserjs `groupSelector.html:5`                               | group names have `<`, `>`, quotes and slashes removed    |
| openuserjs `routes.js:99,345`                                   | the command takes only the client address                |
| openuserjs `app.js:342`                                         | redirect uses the request's own host                     |
| openuserjs `user.js:133-270`                                    | redirect target keeps the checked origin                 |
| openuserjs `scriptViewSourcePage.html:38`                       | echoes the raw request URL, where browsers encode quotes |
| openuserjs `@homepageURL`, `@downloadURL`, `@supportURL` (http) | URL check rejects characters that would be encoded       |
