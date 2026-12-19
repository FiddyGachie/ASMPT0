# Real-World Assumptions for ASMPT0 Testing

40 assumptions across five domains, written the way people actually write them in programmes and projects. Each is formatted for direct entry into ASMPT0. For every assumption the evidence to watch, the most common contradiction, and the exposure it creates are listed.

Review status: **drafted — not human reviewed**. Use as a starting point; adjust wording to match how your organisation talks.

---

## 1. Programme Management (PMO)

---

### PMO-01
**Title:** ERP go-live date will not slip beyond Q3  
**Statement:** The ERP programme will go live by 30 September, as confirmed by the steering committee in January.  
**Department:** PMO  
**Evidence to watch:** Steering committee minutes; milestone tracker; vendor RAG reports  
**Common contradiction:** Vendor dependency slips; a go/no-go gate fails; scope is added after the baseline  
**Exposure:** Sprint plan, resourcing in Q4, related programmes expecting data from the new ERP

---

### PMO-02
**Title:** Steering committee approval at January meeting  
**Statement:** The programme will receive full steering committee approval at the January board meeting, allowing phase 2 to begin.  
**Department:** PMO  
**Evidence to watch:** Board agenda; pre-read distribution; informal signals from executive sponsors  
**Common contradiction:** Item is deferred; a board member requests more time; a risk is escalated before the meeting  
**Exposure:** Phase 2 kick-off, procurement contracts contingent on approval

---

### PMO-03
**Title:** Third-party audit will not require rework  
**Statement:** The external audit of the programme's data-migration outputs will find no material findings that require rework before go-live.  
**Department:** Compliance  
**Evidence to watch:** Audit scope letter; preliminary findings; sample test results  
**Common contradiction:** Auditor flags a gap in reconciliation; a data-quality issue surfaces late  
**Exposure:** Go-live date, sign-off milestone, executive communications

---

### PMO-04
**Title:** Benefit realisation starts in year 1  
**Statement:** The programme will begin realising its stated financial benefits within 12 months of go-live.  
**Department:** Finance  
**Evidence to watch:** Benefits model; adoption tracking; finance sign-off post go-live  
**Common contradiction:** Adoption is slower than modelled; a process change is not embedded; a dependency on another programme has not landed  
**Exposure:** Investment case, board reporting, year-2 budget

---

### PMO-05
**Title:** No change freeze will be imposed before go-live  
**Statement:** The business will not impose a change freeze that prevents the programme completing its final testing window in October.  
**Department:** PMO  
**Evidence to watch:** Year-end freeze policy; finance system freeze calendar; IT change-management schedule  
**Common contradiction:** Finance or IT imposes a freeze that includes the test environment; a security patch creates a freeze  
**Exposure:** Final UAT cycle, regression testing, cutover rehearsal

---

## 2. Business Transformation

---

### TRAN-01
**Title:** Business units will adopt the new operating model by mid-year  
**Statement:** All four business units will operate under the new target operating model by 30 June, as agreed at the December leadership workshop.  
**Department:** Transformation  
**Evidence to watch:** BU readiness assessments; HR restructuring timelines; communications from BU leads  
**Common contradiction:** One BU pushes back on reporting lines; a leadership change delays sign-off  
**Exposure:** Downstream digital programmes that depend on new accountabilities; benefits case

---

### TRAN-02
**Title:** Headcount reduction will be achieved through natural attrition  
**Statement:** The 15% headcount reduction required by the transformation will be achieved through natural attrition and voluntary departure, without compulsory redundancy.  
**Department:** Transformation  
**Evidence to watch:** HR attrition forecast; voluntary departure uptake; workforce modelling  
**Common contradiction:** Attrition rate is below forecast; voluntary scheme is undersubscribed  
**Exposure:** Employment relations risk; timeline; cost case

---

### TRAN-03
**Title:** Shared service centre is operational by September  
**Statement:** The new shared service centre will be fully operational and processing transactions by 1 September.  
**Department:** Operations  
**Evidence to watch:** Premises readiness; recruitment completion; system access provisioning; parallel-run plan  
**Common contradiction:** Premises delayed; recruitment pipeline falls short; system training takes longer than planned  
**Exposure:** Transition from local finance teams; parent programme commitments; Q3 reporting

---

### TRAN-04
**Title:** Union consultation will be completed within the agreed window  
**Statement:** The required union consultation on the new ways of working will be completed within the statutory 30-day window, by 15 March.  
**Department:** Transformation  
**Evidence to watch:** Union response timeline; HR communications; number of collective issues raised  
**Common contradiction:** Union extends the consultation or raises a collective dispute; more individual concerns are raised than expected  
**Exposure:** Implementation timeline; go-live date; reputational risk

---

### TRAN-05
**Title:** Customer journey redesign will not require regulatory approval  
**Statement:** The redesigned end-to-end customer journey does not constitute a material change to regulated processes and will not require prior approval from the regulator.  
**Department:** Compliance  
**Evidence to watch:** Legal opinion; regulatory engagement record; comparable precedent from other firms  
**Common contradiction:** Regulator determines the change is material; legal opinion changes after reviewing the detail  
**Exposure:** Entire programme timeline; go-live; customer communications

---

## 3. Technology & IT Delivery

---

### TECH-01
**Title:** Cloud migration will not exceed agreed cost envelope  
**Statement:** The cloud migration will be delivered within the approved cost envelope of £4.2m, as modelled by the architecture team in October.  
**Department:** IT  
**Evidence to watch:** Monthly spend tracking; re-estimates after each sprint; licensing consumption figures  
**Common contradiction:** Data egress costs are underestimated; a workload cannot be right-sized; licensing model changes  
**Exposure:** Contingency reserve; next programme increment; TCO model for the business case

---

### TECH-02
**Title:** Legacy API will remain available until the new platform is live  
**Statement:** The legacy payments API will continue to operate without deprecation until the new platform goes live in April.  
**Department:** IT  
**Evidence to watch:** Vendor support statements; deprecation notices; architecture change log  
**Common contradiction:** Vendor announces accelerated deprecation; a security vulnerability forces earlier retirement  
**Exposure:** All integrations that have not yet migrated; cutover plan; rollback option

---

### TECH-03
**Title:** Single sign-on integration will be completed before UAT  
**Statement:** SSO integration with the identity provider will be completed and in the test environment before user acceptance testing begins on 14 April.  
**Department:** IT  
**Evidence to watch:** Sprint velocity on SSO story; Platform team capacity; test environment promotion schedule  
**Common contradiction:** Platform team is pulled onto an incident; an SSO scope item is not estimated correctly  
**Exposure:** UAT window; go-live date; test coverage

---

### TECH-04
**Title:** Performance testing will confirm the platform can handle peak load  
**Statement:** Non-functional performance testing will confirm that the new platform handles 150% of peak load within the agreed response-time SLA before the go/no-go decision.  
**Department:** IT  
**Evidence to watch:** Test environment spec; test data preparation; test scripts; load model  
**Common contradiction:** Test environment is not production-equivalent; test data is not representative; a bottleneck is found late  
**Exposure:** Go/no-go gate; go-live date; DR and failover plan

---

### TECH-05
**Title:** Data migration dry run will complete with no material errors  
**Statement:** The first full data migration dry run will complete with fewer than 0.1% error records, meeting the threshold defined in the data quality charter.  
**Department:** IT  
**Evidence to watch:** Source data quality report; migration tool validation; error log from each rehearsal  
**Common contradiction:** Source data has unexpected nulls; a mapping rule is incorrect; referential integrity fails  
**Exposure:** Live migration schedule; go-live date; sign-off milestone; audit

---

### TECH-06
**Title:** Cyber Essentials Plus recertification will not be blocked by the migration  
**Statement:** The cloud migration will not introduce any control gaps that would block Cyber Essentials Plus recertification in November.  
**Department:** IT  
**Evidence to watch:** Accreditation body requirements; architecture decisions against controls; pen test findings  
**Common contradiction:** A control is inadvertently weakened during migration; the accreditation body changes a requirement  
**Exposure:** Recertification date; regulatory obligations; insurance requirements

---

### TECH-07
**Title:** No critical incidents during the system freeze window  
**Statement:** No P1 or P2 incidents will occur in production during the 72-hour system freeze window preceding cutover.  
**Department:** IT  
**Evidence to watch:** Incident trends; change freeze exceptions; monitoring alerts  
**Common contradiction:** An unplanned event (security patch, hardware failure) triggers a P1 during the freeze  
**Exposure:** Cutover decision; hypercare staffing; rollback readiness

---

## 4. Procurement & Supply Chain

---

### PROC-01
**Title:** Primary supplier will maintain delivery lead times through Q4  
**Statement:** The primary logistics supplier will maintain the current 5-day delivery lead time for all standard orders throughout Q4, as stated in the annual service review.  
**Department:** Procurement  
**Evidence to watch:** Supplier service reports; contract SLAs; news of raw material or labour disruption  
**Common contradiction:** Supplier notifies of capacity constraint; a logistics strike; a raw-material shortage  
**Exposure:** Customer fulfilment commitments; Q4 sales targets; safety-stock levels

---

### PROC-02
**Title:** Single-source component will remain available at current price  
**Statement:** The single-source electronic component (Part 4521-B) will remain available at the contracted price of £12.40 per unit through to the end of the financial year.  
**Department:** Procurement  
**Evidence to watch:** Supplier allocation notices; commodity price index; allocation emails  
**Common contradiction:** Supplier allocates less than forecast demand; price is renegotiated upward; a competing customer locks in a larger allocation  
**Exposure:** Bill-of-materials cost; product margin; production schedule

---

### PROC-03
**Title:** New supplier will pass qualification by February  
**Statement:** The alternative supplier being onboarded as a second source will pass all qualification tests and be approved for production orders by 28 February.  
**Department:** Procurement  
**Evidence to watch:** Qualification test results; sample sign-off; supplier corrective-action timeline  
**Common contradiction:** A sample fails dimensional tolerance; the supplier requests more time for corrective action  
**Exposure:** Sole-source dependency through Q2; contingency plan; production schedule

---

### PROC-04
**Title:** Customs clearance will not exceed 3 days at the EU border  
**Statement:** Post-Brexit customs clearance for components imported from the EU will not exceed 3 working days on average, in line with current experience.  
**Department:** Procurement  
**Evidence to watch:** Customs clearance actuals; HMRC guidance updates; commodity code changes  
**Common contradiction:** A regulatory change requires new documentation; a commodity code is reclassified; clearance times increase at a specific port  
**Exposure:** JIT production schedule; buffer stock; customer delivery commitments

---

### PROC-05
**Title:** Warehousing capacity will be sufficient through peak season  
**Statement:** The contracted third-party warehousing capacity of 8,000 pallet spaces will be sufficient to manage peak season demand through November and December.  
**Department:** Operations  
**Evidence to watch:** Demand forecast; pallet utilisation reports; 3PL capacity notices  
**Common contradiction:** Demand forecast is revised upward; a concurrent customer uses more than expected space; 3PL offers space to a competing customer  
**Exposure:** Overflow storage cost; fulfilment lead time; customer service levels

---

### PROC-06
**Title:** Raw material price will not exceed the hedged rate  
**Statement:** Spot prices for copper will not exceed the hedged rate of £8,200 per tonne, as covered by the treasury team's forward contracts through March.  
**Department:** Finance  
**Evidence to watch:** LME daily prices; contract expiry dates; hedge coverage ratio  
**Common contradiction:** Spot price exceeds the hedge; hedges are not rolled in time; a large unhedged order is placed  
**Exposure:** Cost of goods; gross margin; product pricing decisions

---

### PROC-07
**Title:** Supplier will maintain ISO 9001 certification  
**Statement:** The tier-1 supplier will maintain its ISO 9001 certification and will not receive any major non-conformance findings at the August surveillance audit.  
**Department:** Procurement  
**Evidence to watch:** Previous audit results; supplier corrective actions; surveillance audit date  
**Common contradiction:** Auditor issues a major non-conformance; supplier loses certification; customer base requires re-qualification  
**Exposure:** Preferred-supplier status; contract renewal; production line approval

---

## 5. Finance & Investment

---

### FIN-01
**Title:** Interest rate will not exceed 5.5% over the investment period  
**Statement:** The base rate will not exceed 5.5% over the 36-month investment period, in line with the central scenario used in the business case.  
**Department:** Finance  
**Evidence to watch:** Bank of England forward guidance; MPC minutes; independent economic forecasts  
**Common contradiction:** Rate increases beyond the base scenario; the business case's sensitivity analysis is breached  
**Exposure:** Debt-servicing cost; IRR; viability of the investment case

---

### FIN-02
**Title:** Foreign exchange rate will stay within the hedged corridor  
**Statement:** The GBP/USD exchange rate will remain within the hedged corridor of 1.20–1.35 for the duration of the US expansion project.  
**Department:** Finance  
**Evidence to watch:** Daily FX rates; hedge coverage; contract payment schedule  
**Common contradiction:** Rate moves outside the corridor; hedge coverage expires before project completion; a large unhedged payment is required  
**Exposure:** Project cost in sterling; budget variance; board reporting

---

### FIN-03
**Title:** Tax treatment of the restructuring will be agreed with HMRC  
**Statement:** The proposed group restructuring will receive advance agreement from HMRC that the transaction qualifies for group-relief treatment, before contracts are exchanged.  
**Department:** Finance  
**Evidence to watch:** HMRC correspondence; tax counsel opinion; comparable clearances  
**Common contradiction:** HMRC requests further information; clearance is refused or qualified  
**Exposure:** Transaction timeline; deal cost; regulatory filing

---

### FIN-04
**Title:** Annual revenue will grow at 8% in year 2  
**Statement:** Revenue will grow at 8% in year 2 of the plan, as modelled in the base case approved by the board in September.  
**Department:** Finance  
**Evidence to watch:** Monthly actuals vs plan; pipeline conversion rates; sales team headcount against target  
**Common contradiction:** Conversion rates fall below model; a key account is lost; a competitor launches a competing product  
**Exposure:** Year-2 cost base; headcount plan; refinancing assumptions

---

### FIN-05
**Title:** Working capital facility will be renewed on current terms  
**Statement:** The £15m revolving credit facility will be renewed by the existing banking syndicate on current pricing terms at the June renewal date.  
**Department:** Finance  
**Evidence to watch:** Bank relationship signals; leverage covenant headroom; market credit spreads  
**Common contradiction:** A bank exits the syndicate; credit spreads widen; a covenant breach triggers renegotiation  
**Exposure:** Liquidity; operational working capital; investment programme drawdown

---

## 6. Cross-domain and project-level assumptions (bonus set)

The following are shorter and directly testable with ASMPT0 from day one on a development site.

---

### X-01
**Statement:** The project sponsor will remain in post for the duration of the programme.  
**Department:** PMO

### X-02
**Statement:** Legal review will be completed within the two-week window allocated in the project plan.  
**Department:** PMO

### X-03
**Statement:** The key SME will be available for 20% of their time throughout the discovery phase.  
**Department:** PMO

### X-04
**Statement:** The integration testing environment will be available from 1 March and will not be shared with another programme.  
**Department:** IT

### X-05
**Statement:** No additional scope will be added to the programme after the design freeze on 15 January.  
**Department:** PMO

### X-06
**Statement:** The two external consultants will not be rotated off the account before the end of phase 1.  
**Department:** Transformation

### X-07
**Statement:** The data warehouse will be migrated before the new BI tool goes live.  
**Department:** IT

### X-08
**Statement:** Customer communications will be drafted and approved within the three-week window in the cutover plan.  
**Department:** Transformation

### X-09
**Statement:** The regulator will not issue new guidance on this topic during the programme delivery window.  
**Department:** Compliance

### X-10
**Statement:** The programme will not be paused or reprioritised due to M&A activity in the financial year.  
**Department:** PMO

---

## Relationships to record (examples to wire up after creating assumptions)

| From | Relationship | To | Class |
|---|---|---|---|
| ERP go-live date (PMO-01) | constrains | Go-live milestone | verified |
| Go-live milestone | contributes to | Q4 revenue commitment | verified |
| SSO integration (TECH-03) | constrains | UAT milestone | verified |
| UAT milestone | delivers to | Portal go-live commitment | verified |
| Primary supplier lead time (PROC-01) | constrains | Customer fulfilment milestone | verified |
| Customer fulfilment milestone | contributes to | Q4 sales commitment | inferred |
| Annual revenue growth (FIN-04) | constrains | Year-2 hiring plan | verified |

---

## How to use in ASMPT0

1. **Install the demo first** (Settings) so you have a workspace to compare against.  
2. **Create a workspace** named after a programme (e.g. "ERP Modernisation" or "Cloud Migration").  
3. **Connect a Jira project and a Confluence space.** The status pages and ticket bodies are where real evidence will come from.  
4. **Record one assumption**, accept it as active.  
5. **Run discovery** — look at what it finds and check it against the expected evidence columns above. Record what it misses or mis-labels; those are future dataset pack cases.  
6. **Add evidence manually** from the linked Jira issues and Confluence pages. Verify one piece.  
7. **Record the relationships** from the examples above. Review each as verified or inferred.  
8. **Trigger a change** — edit the Jira ticket or Confluence page to show a slip or a contradicting update.  
9. **Sync and investigate** — check that the assumption moves to Challenged, that the paths match the relationship table, and that the investigation lists the right unresolved questions.  
10. **Propose a Jira follow-up** and walk through the approval flow.

---

*Source: AI-drafted from common PMO, transformation, IT, procurement and finance programme patterns. Not specific to any real organisation. Human review and adaptation required before use in a customer context.*
