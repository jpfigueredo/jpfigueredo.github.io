Feature: Language of the site

  The site is in English by default and can be switched to Portuguese and
  back. A missing translation, a broken language switch or a header that
  does not re-render shows up as text that stays in the other language.
  Every scenario also fails on a request outside the local server, an
  uncaught exception or a console.error (steps/fixtures.ts).

  Scenario: Switching between English and Portuguese changes the header text
    Given the visitor opens "/projects/ohara" directly
    Then the site header shows the text "Software Developer & Tech Enthusiast"
    And the site header shows the text "Contact"
    When they switch the language with the button "Switch to Portuguese"
    Then the site header shows the text "Desenvolvedor de Software & Entusiasta de Tecnologia"
    And the site header shows the text "Contato"
    And the site header does not show the text "Software Developer & Tech Enthusiast"
    When they switch the language with the button "Switch to English"
    Then the site header shows the text "Software Developer & Tech Enthusiast"
    And the site header shows the text "Contact"
    And the site header does not show the text "Desenvolvedor de Software & Entusiasta de Tecnologia"
    And no script error was reported
