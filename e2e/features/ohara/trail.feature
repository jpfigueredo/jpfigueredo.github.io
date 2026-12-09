Feature: Ohara inside the portfolio

  The reading trail app, embedded in the site by an iframe. These scenarios
  go through the site, the composed Pages build and the Ohara front at once:
  the iframe loads the Ohara build from the same origin as the site.
  Every scenario also fails on a request outside the local server, an
  uncaught exception or a console.error, in the site or in the embedded app
  (steps/fixtures.ts).

  Scenario: A visitor opens the reading trail from the home page
    Given the visitor is on the home page
    When they open the project link "Ohara — View live"
    Then the address bar shows the path "/projects/ohara"
    And the embedded Ohara shows the trail "Sistemas Distribuídos & Arquitetura de Software"
    And the embedded Ohara shows the work "Domain-Driven Design" from 2003
    And no script error was reported

  Scenario: A visitor reads a work, follows a related one and closes it
    Given the visitor is on the Ohara project page
    When they open the work "Domain-Driven Design" from 2003 in the embedded Ohara
    Then a dialog shows the work "Domain-Driven Design"
    When they follow the related work "Microservices Patterns" in the dialog
    Then a dialog shows the work "Microservices Patterns"
    When they close the dialog with "Fechar"
    Then no dialog is open in the embedded Ohara
    And no script error was reported

  Scenario: The trail is a list in lineage order with one place to start
    Given the visitor is on the Ohara project page
    Then the first work of the embedded trail is "On Computable Numbers, with an Application to the Entscheidungsproblem" from 1936
    And exactly one work of the embedded trail is marked "comece aqui"
    And the work "On Computable Numbers, with an Application to the Entscheidungsproblem" from 1936 is marked "comece aqui"
    And the work "On Computable Numbers, with an Application to the Entscheidungsproblem" from 1936 is marked "em preparo"
    And the work "On Computable Numbers, with an Application to the Entscheidungsproblem" from 1936 links to its source over https in a new tab
    And no script error was reported
