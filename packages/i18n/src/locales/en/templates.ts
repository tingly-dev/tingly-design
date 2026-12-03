/** Starter templates: what the New dialog offers beside Blank, and the copy written into a project made from one. */
export default {
  heading: 'Start from a template',
  blank: 'Blank',
  blankDesign: 'One empty artboard in your chosen size.',
  blankSlides: 'One empty cover in your chosen size.',
  blankDocs: 'One empty tab.',
  emptyHint: 'No templates for this kind yet — start blank.',
  previewFailed: 'Preview unavailable',
  quarterly: {
    name: 'Quarterly review',
    desc: 'A board-ready review: headline results, revenue, what worked, and the next quarter.',
    sampleTitle: 'Northwind Q3 review',
    coverKicker: 'NORTHWIND STUDIO · Q3 2026',
    coverTitle: 'A quarter of steady growth',
    coverSub: 'Quarterly review · prepared by the leadership team',
    coverFooter: 'Confidential · October 2026',
    hEyebrow: '01 · HIGHLIGHTS',
    hTitle: 'Three numbers that tell the story',
    hNote: 'Every figure is pulled from the finance sheet of 30 September.',
    k1v: '+18%',
    k1c: 'Revenue vs Q2',
    k2v: '4,120',
    k2c: 'New accounts',
    k3v: '94%',
    k3c: 'Renewals kept',
    rEyebrow: '02 · REVENUE',
    rTitle: 'Growth came from the mid-market',
    rBody: 'Recurring revenue reached $4.6M, up 18% on the previous quarter. Mid-market accounts grew fastest; enterprise renewals stayed flat.',
    rBig: '$4.6M',
    rBigCaption: 'recurring revenue in Q3',
    rSideTitle: 'Where it came from',
    rSide1: 'Mid-market · +31%',
    rSide2: 'Self-serve · +12%',
    rSide3: 'Enterprise · +2%',
    wEyebrow: '03 · THE QUARTER',
    wTitle: 'What worked, and what did not',
    wGoodTitle: 'What worked',
    wBadTitle: 'What held us back',
    wGood1: 'The new onboarding cut time-to-first-project by half.',
    wGood2: 'Partner referrals brought a third of new accounts.',
    wGood3: 'Support first response fell under two hours.',
    wBad1: 'The enterprise pilot slipped by three weeks.',
    wBad2: 'Billing migrations took longer than planned.',
    wBad3: 'Two senior roles are still open.',
    nEyebrow: '04 · NEXT',
    nTitle: 'Three priorities for Q4',
    n1: 'Close the enterprise pilot and publish the case study.',
    n2: 'Ship usage-based billing to every plan.',
    n3: 'Hire the two open roles before November.',
    endTitle: 'Thank you',
    endSub: 'Questions and discussion',
    endContact: 'finance@northwind.studio',
  },
  launch: {
    name: 'Product launch',
    desc: 'A launch story in five slides: the problem, the product, three features and the call to action.',
    sampleTitle: 'Atlas launch',
    coverKicker: 'ATLAS 2.0',
    coverTitle: 'Plan less. Ship more.',
    coverSub: 'The workspace that turns scattered notes into a plan your team can run.',
    coverTag: 'Launching today',
    pEyebrow: 'THE PROBLEM',
    pTitle: 'Plans die in tools that do not talk',
    pBody: 'Teams keep goals in docs, tasks in boards and decisions in chat. By Friday nobody knows which version is true.',
    pL1: 'Goals in docs',
    pL2: 'Tasks in boards',
    pL3: 'Decisions in chat',
    sEyebrow: 'THE PRODUCT',
    sTitle: 'Atlas brings the plan to one place',
    sBody: 'Capture a goal, break it into work, and watch progress without copying anything twice.',
    sC1: 'Goals',
    sC2: 'Timeline',
    sC3: 'Owners',
    sC4: 'Updates',
    fEyebrow: 'WHAT IS NEW',
    fTitle: 'Three things you will feel on day one',
    f1t: 'Live plan',
    f1b: 'Goals and tasks update together, so the plan never drifts.',
    f2t: 'One timeline',
    f2b: 'See every team on one calendar, from kickoff to launch.',
    f3t: 'Quiet updates',
    f3b: 'A weekly digest replaces the stand-up nobody reads.',
    ctaTitle: 'Start your next plan in Atlas',
    ctaSub: 'Free for teams up to ten. Import your first board in a minute.',
    ctaUrl: 'atlas.app/start',
    ctaFooter: 'Atlas 2.0 · available today',
  },
  retro: {
    name: 'Project retrospective',
    desc: 'A calm five-slide retro: what shipped, what went well, what to change, and the actions that follow.',
    sampleTitle: 'Checkout project retro',
    coverKicker: 'PROJECT RETRO · CHECKOUT',
    coverTitle: 'What we learned shipping checkout',
    coverSub: 'Two months, six people, one release.',
    coverDate: 'Retro · 2 October 2026',
    sEyebrow: 'WHAT SHIPPED',
    sTitle: 'We did the thing',
    sBig: '6 weeks',
    sCaption: 'from kickoff to launch',
    sL1: 'New payment step',
    sL2: 'Saved cards',
    sL3: 'Order confirmation',
    sL4: 'Admin refunds',
    gEyebrow: 'KEEP DOING',
    gTitle: 'What went well',
    g1: 'Design and engineering paired from day one.',
    g2: 'We tested with real customers every Friday.',
    g3: 'The launch checklist caught two blockers.',
    iEyebrow: 'CHANGE NEXT TIME',
    iTitle: 'What to improve',
    i1: 'The scope grew in week three without a reset.',
    i2: 'Handoffs between teams stalled for days.',
    i3: 'We wrote the docs after launch, not during.',
    aEyebrow: 'ACTIONS',
    aTitle: 'Small changes, named owners',
    aCol: 'Change',
    aOwner: 'Owner',
    aWhen: 'When',
    a1: 'Freeze scope at kickoff',
    a1o: 'Maya',
    a1w: 'Next project',
    a2: 'Pair a designer with an engineer every week',
    a2o: 'Sam',
    a2w: 'From Monday',
    a3: 'Write docs as we build',
    a3o: 'Priya',
    a3w: 'Ongoing',
    aClose: 'Review again in six weeks.',
  },
  productSpec: {
    name: 'Product spec',
    desc: 'A short, decision-ready spec: summary, problem, goals, proposal, metrics and open questions.',
    sampleTitle: 'Product spec',
    tabTitle: 'Spec',
    body: `# {{title}}

Status: Draft · Owner: [your name] · Updated: [date]

## Summary

One paragraph a busy reader can act on: what this is, who it is for, and why now.

## Problem

What is broken or missing today? Who feels it, and what does it cost them? Link evidence: interviews, tickets, numbers.

## Goals

- A measurable outcome this work should reach.
- A second outcome, if there is one.

## Non-goals

- Something a reader might expect that this work deliberately leaves out.

## Proposal

How it will work, in enough detail to argue about. Add a sketch, a flow or a file.

### User stories

- As a [role], I want [an action], so that [a result].
- As a [role], I want [an action], so that [a result].

## Success metrics

| Metric | Baseline | Target |
| --- | --- | --- |
| Activation rate | 41% | 55% |
| Time to first project | 9 min | 4 min |

## Open questions

- [ ] The decision this spec still needs.
- [ ] Another one.

## Timeline

| Week | What |
| --- | --- |
| 1 | Build the smallest end-to-end path |
| 2 | Test with five customers |
| 3 | Ship and measure |
`,
  },
  meetingNotes: {
    name: 'Meeting notes',
    desc: 'Attendees, agenda, decisions and action items — the record a meeting should leave behind.',
    sampleTitle: 'Weekly product sync',
    tabTitle: 'Notes',
    body: `# {{title}}

**Date:** [date] · **Time:** 30 min · **Facilitator:** [name]

## Attendees

- [name] · product
- [name] · design
- [name] · engineering
- [name] · data

## Agenda

1. Review last week's numbers.
2. Decide on the onboarding change.
3. Agree next steps for the beta.

## Decisions

| Decision | Owner | Notes |
| --- | --- | --- |
| Ship the shorter onboarding to 50% of users | [name] | Measure activation for two weeks |
| Delay the beta by one week | [name] | Waiting on the legal review |

## Action items

- [ ] [name] — send the test plan by Thursday.
- [ ] [name] — book five customer calls.
- [ ] [name] — update the launch checklist.

## Notes

Anything said that is not a decision or an action: context, concerns, and what to read before the next meeting.
`,
  },
  decisionRecord: {
    name: 'Decision record',
    desc: 'One decision, written down: status, context, the choice, its consequences and the alternatives.',
    sampleTitle: 'ADR-001 Choose a queue',
    tabTitle: 'ADR-001',
    body: `# {{title}}

- **Status:** Proposed
- **Date:** [date]
- **Deciders:** [names]
- **Supersedes:** none

## Context

What forces are at play? Write the constraints a reader needs before the decision makes sense: traffic, team size, cost, deadlines.

## Decision

The choice, in one or two sentences, stated plainly.

We will use [option] for [scope], starting [when].

## Consequences

### Positive

- What becomes easier.

### Negative

- What becomes harder, and how we will live with it.

## Alternatives considered

- **[Option]** — why it was rejected.
- **[Option]** — why it was rejected.

## Links

- The issue, the prototype, the benchmark.
`,
  },
  flowchart: {
    name: 'Flowchart',
    desc: 'A five-step checkout flow and its branches, ready to relabel with your own process.',
    sampleTitle: 'Checkout flow',
    b1Title: 'Checkout flow',
    b1Sub: 'From cart to receipt in five steps',
    b1Foot: 'Every step can be abandoned; the cart is kept for 30 days.',
    kicker1: 'FLOW',
    s1t: 'Cart',
    s1b: 'Review items',
    s2t: 'Address',
    s2b: 'New or saved',
    s3t: 'Payment',
    s3b: 'Card or wallet',
    s4t: 'Review',
    s4b: 'Confirm order',
    s5t: 'Receipt',
    s5b: 'Email sent',
    b2Title: 'Where it can branch',
    b2Sub: 'The paths a flow diagram usually forgets',
    b2Foot: 'Half of abandoned checkouts resume when the cart is remembered.',
    kicker2: 'BRANCHES',
    br1t: 'Payment fails',
    br1b: 'Offer another method, then retry once.',
    br2t: 'Address invalid',
    br2b: 'Ask for the missing field only.',
    br3t: 'User leaves',
    br3b: 'Email a resume link after an hour.',
  },
  wireframe: {
    name: 'Wireframe',
    desc: 'A grey-box home page in desktop and mobile sizes, for arguments about layout before colour.',
    sampleTitle: 'Home wireframe',
    b1Title: 'Home · desktop',
    b1Nav1: 'Product',
    b1Nav2: 'Pricing',
    b1Nav3: 'Docs',
    b1Nav4: 'Sign in',
    b1Hero: 'A headline that says what this is',
    b1Body: 'One sentence of supporting copy, then the primary action.',
    b1Cta: 'Get started',
    b1Card1: 'Feature one',
    b1Card2: 'Feature two',
    b1Card3: 'Feature three',
    b1Foot: '© 2026 Your company',
    b2Title: 'Home · mobile',
    b2Menu: 'Menu',
  },
  moodboard: {
    name: 'Mood board',
    desc: 'A palette, a type specimen and two directions, so a look is decided before a single screen.',
    sampleTitle: 'Brand mood board',
    b1Title: 'Brand mood',
    b1Sub: 'Palette and voice before pixels',
    c1: 'Terracotta',
    c2: 'Sand',
    c3: 'Sage',
    c4: 'Ink',
    c5: 'Paper',
    typeSample: 'Aa',
    typeLabel: 'Display · 96 / 1.0',
    quote: 'Warm, assured, a little tactile.',
    keywords: 'earthy · calm · crafted',
    b2Title: 'Direction',
    b2Sub: 'Pick one before choosing type',
    dir1t: 'Quiet confidence',
    dir1b: 'Generous margins, one accent, honest photography.',
    dir2t: 'Hand-made',
    dir2b: 'Rounded shapes and a warm paper ground.',
    b2Note: 'Both directions can use the same palette; they differ in rhythm, not colour.',
  },
};
