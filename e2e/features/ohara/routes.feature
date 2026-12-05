Feature: Addresses of the Ohara app inside the portfolio

  The Ohara app keeps its screen in the hash of its own address
  (#/obras/<id>, #/trilhas/<id>). The project page hands its hash on to the
  iframe, so /projects/ohara#/obras/<id> is a link to that work. Going back
  from a work lands on the trail, whether the work was opened from the
  trail or the visitor arrived by a link to it.
  "Going back" here is history.back() in the page, which walks the tab's
  history, iframe entries included. It is not the browser's back button:
  that one is browser UI, which the headless shell does not have, and
  Chromium may skip with it the trail entry the app writes without a user
  gesture on a direct entry, so these scenarios do not cover that button.

  Scenario: A link to a work opens it inside the portfolio
    Given the visitor opens "/projects/ohara#/obras/lamport-1978" directly
    Then a dialog shows the work "Time, Clocks, and the Ordering of Events in a Distributed System"
    And the embedded Ohara shows the trail "Sistemas Distribuídos & Arquitetura de Software"
    And there is a link "open outside the portfolio ↗" to "/apps/ohara/front/index.html#/obras/lamport-1978"
    And no script error was reported

  Scenario: Going back after arriving by a link to a work lands on the trail
    Given the visitor opens "/projects/ohara#/obras/lamport-1978" directly
    Then a dialog shows the work "Time, Clocks, and the Ordering of Events in a Distributed System"
    And the embedded Ohara has put the trail under the work
    When they go back one step in the tab's history
    Then no dialog is open in the embedded Ohara
    And the embedded Ohara shows the trail "Sistemas Distribuídos & Arquitetura de Software"
    And the address is "/projects/ohara#/obras/lamport-1978"
    And no script error was reported

  Scenario: Going back after opening a work from the trail lands on the trail
    Given the visitor is on the Ohara project page
    When they open the work "Domain-Driven Design" from 2003 in the embedded Ohara
    Then a dialog shows the work "Domain-Driven Design"
    When they go back one step in the tab's history
    Then no dialog is open in the embedded Ohara
    And the embedded Ohara shows the trail "Sistemas Distribuídos & Arquitetura de Software"
    And the address is "/projects/ohara"
    And no script error was reported

  Scenario: A link to a work that does not exist says so and leads to the trail
    Given the visitor opens "/projects/ohara#/obras/nao-existe" directly
    Then the embedded Ohara shows the heading "Endereço não encontrado"
    And no dialog is open in the embedded Ohara
    When they follow the link "← ir para a trilha" in the embedded Ohara
    Then the embedded Ohara shows the trail "Sistemas Distribuídos & Arquitetura de Software"
    And the address is "/projects/ohara#/obras/nao-existe"
    And no script error was reported
