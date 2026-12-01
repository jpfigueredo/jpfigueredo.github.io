Feature: Home page

  The entry point of the site. A bundle that does not load, a module that
  fails to resolve or a route that does not render shows up here first.
  Every scenario also fails on an uncaught exception or a console.error,
  in the page or in an embedded app (steps/fixtures.ts).

  Scenario: The home page shows its heading, project links and live thumbnails
    Given the visitor is on the home page
    Then the page title mentions "Portfolio (failure probe)"
    And the main heading reads "João Pedro Figueredo"
    And there is a link "Ohara — View live" to "/projects/ohara"
    And there is a link "Kafka Viz — View live" to "/projects/kafka-viz"
    And the thumbnail in the link "Ohara — View live" shows the heading "Sistemas Distribuídos & Arquitetura de Software"
    And the thumbnail in the link "Kafka Viz — View live" shows the text "Kafka Viz"
    And no script error was reported
