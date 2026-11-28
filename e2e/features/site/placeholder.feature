# Placeholder, so that bddgen has a feature to generate tests from. The
# critical journeys replace it; nothing runs it in CI yet.
Feature: Composed site

  Scenario: The home page is served from the local build
    Given the visitor is on the home page
    Then the page title mentions "Portfolio"
