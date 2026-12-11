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
  The same addresses also work outside the portfolio: in a tab of its own,
  the app shows the trail with the work open, and inside the iframe its
  "abrir fora do portfólio" link opens the address the iframe is at.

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

  Scenario: A link to a work opened in a tab of its own shows the trail with the work
    Given the visitor opens "/apps/ohara/front/index.html#/obras/lamport-1978" directly
    Then the page shows the Ohara trail "Sistemas Distribuídos & Arquitetura de Software" on its own, not the portfolio
    And the page shows a dialog with the work "Time, Clocks, and the Ordering of Events in a Distributed System"
    And the page has no link "abrir fora do portfólio ↗"
    And no script error was reported

  Scenario: Going back after a related work and "Fechar" leaves the project, not back to the work
    Given the visitor is on the home page
    And the visitor opens "/projects/ohara" directly
    When they open the work "Domain-Driven Design" from 2003 in the embedded Ohara
    Then a dialog shows the work "Domain-Driven Design"
    When they follow the related work "Microservices Patterns" in the dialog
    Then a dialog shows the work "Microservices Patterns"
    When they close the dialog with "Fechar"
    Then no dialog is open in the embedded Ohara
    And the embedded Ohara has left the entry of the work
    When they go back one step in the tab's history
    Then the address is "/"
    And there is a link "Ohara — View live" to "/projects/ohara"
    And no script error was reported

  Scenario: Going back twice after arriving by a link to a work leaves the app
    Given the visitor is on the home page
    And the visitor opens "/projects/ohara#/obras/lamport-1978" directly
    Then a dialog shows the work "Time, Clocks, and the Ordering of Events in a Distributed System"
    And the embedded Ohara has put the trail under the work
    When they go back one step in the tab's history
    Then no dialog is open in the embedded Ohara
    And the embedded Ohara shows the trail "Sistemas Distribuídos & Arquitetura de Software"
    When they go back one step in the tab's history
    Then the address is "/"
    And there is a link "Ohara — View live" to "/projects/ohara"
    And no script error was reported

  # While a work is open, the dialog's scrim covers the link (a click there
  # lands on the scrim), so the scenario goes back to the trail first. The
  # address the app writes then (#/trilhas/<id>) differs from the one the
  # iframe loaded, so a link that kept its first address would fail here.
  Scenario: The link to open outside the portfolio, from inside it, opens the address the app is at
    Given the visitor opens "/projects/ohara#/obras/lamport-1978" directly
    Then a dialog shows the work "Time, Clocks, and the Ordering of Events in a Distributed System"
    And the embedded Ohara has put the trail under the work
    When they go back one step in the tab's history
    Then no dialog is open in the embedded Ohara
    When they click the uncovered end of the link "abrir fora do portfólio ↗" in the embedded Ohara
    Then a new tab opens at "/apps/ohara/front/index.html#/trilhas/distributed-systems-architecture", the address of the embedded Ohara
    And the new tab shows the Ohara trail "Sistemas Distribuídos & Arquitetura de Software" on its own, not the portfolio
    And the new tab shows no dialog
    And the new tab has no link "abrir fora do portfólio ↗"
    And no script error was reported
