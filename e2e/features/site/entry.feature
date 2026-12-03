Feature: Entering the site by URL

  A visitor who follows a saved or shared link, or reloads the page, loads
  a route directly instead of navigating to it inside the site. The old
  address of the Ohara page must still lead there, with the query and the
  fragment of the link kept.
  The local server answers an unknown path with index.html and status 200,
  while GitHub Pages answers with 404.html and status 404, so these
  scenarios check what the page shows, not the status code.
  Every scenario also fails on a request outside the local server, an
  uncaught exception or a console.error (steps/fixtures.ts).

  Scenario: The Ohara project page loads when its address is opened directly
    Given the visitor opens "/projects/ohara" directly
    Then the address is "/projects/ohara"
    And the main heading reads "Ohara"
    And no script error was reported

  Scenario: The old address of the Ohara page redirects, keeping the query and the fragment
    Given the visitor opens "/projects/sw-timeline?x=1#y" directly
    Then the address is "/projects/ohara?x=1#y"
    And the main heading reads "Ohara"
    And no script error was reported
