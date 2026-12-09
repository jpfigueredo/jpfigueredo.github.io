Feature: Language of the site

  The site is in English by default and can be switched to Portuguese and
  back. A missing translation, a broken language switch or a header that
  does not re-render shows up as text that stays in the other language.
  The choice is saved in the browser and kept across reloads and pages; with
  none saved the site starts in English, and a saved value it does not
  support falls back to English.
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

  Scenario: A saved choice of Portuguese is kept after a reload
    Given the visitor opens "/projects/ohara" directly
    And the browser has the language "pt" saved
    When they reload the page
    Then the site header shows the text "Contato"
    And the site header does not show the text "Contact"
    And no script error was reported

  Scenario: The language chosen on one page is kept on another page and after a reload
    Given the visitor opens "/projects/ohara" directly
    When they switch the language with the button "Switch to Portuguese"
    Then the saved language is "pt"
    When the visitor opens "/projects/kafka-viz" directly
    Then the site header shows the text "Contato"
    When they reload the page
    Then the site header shows the text "Contato"
    And the saved language is "pt"
    And no script error was reported

  Scenario Outline: An unsupported saved language falls back to English
    Given the visitor opens "/projects/ohara" directly
    And the browser has the language "<saved>" saved
    When they reload the page
    Then the site header shows the text "Contact"
    And the saved language is "en"
    And no script error was reported

    Examples:
      | saved   |
      | fr      |
      | garbage |
