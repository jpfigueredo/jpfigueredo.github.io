Feature: Unknown addresses and render errors

  An address the site does not have shows the site's own "page not found"
  page, in the visitor's language, with a way back home. An error while a
  page renders shows the site's own error page, without the error message
  or a stack trace.

  On GitHub Pages an unknown address is answered with 404.html, a copy of
  index.html (scripts/compose-pages.sh), so the app boots on that address
  and the router decides what to show. `vite preview` answers it with
  index.html instead; both serve the same document, so the router sees the
  same address either way.

  Scenario: An unknown address shows the page not found, with a link home
    Given the visitor opens the address "/this-page-does-not-exist"
    Then the main heading reads "Page not found"
    And there is a link "Back to home" to "/"
    And the page does not show the text "Unexpected Application Error!"
    And no script error was reported

  Scenario: The page not found follows the language the visitor picks
    Given the visitor opens the address "/projetos/nao-existe"
    When they press the button "Switch to Portuguese"
    Then the main heading reads "Página não encontrada"
    And there is a link "Voltar para o início" to "/"
    And no script error was reported

  Scenario: Going home and back again stays in the same document
    Given the visitor opens the address "/projects/does-not-exist"
    When they follow the link "Back to home"
    Then the main heading reads "João Pedro Figueredo"
    When they go back in the browser history
    Then the main heading reads "Page not found"
    And the document was not loaded again since the visitor opened it
    And no script error was reported

  Scenario: The old address of the Ohara page still redirects, query and fragment kept
    Given the visitor opens the address "/projects/sw-timeline?from=old-link#top"
    Then the address is now "/projects/ohara?from=old-link#top"
    And the main heading reads "Ohara"
    And no script error was reported

  Scenario: An error while a page renders shows the error page, without details
    Given the browser fails with "e2e injected failure" when the site observes element visibility
    When the visitor opens the address "/"
    Then the main heading reads "Something went wrong"
    And there is a link "Back to home" to "/"
    And the page does not show the text "e2e injected failure"
    And the page does not show the text "Unexpected Application Error!"
    And the injected failure "e2e injected failure" was logged by the site
    And no script error was reported
