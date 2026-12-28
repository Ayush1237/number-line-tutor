# Methodology: evidence, design choices and honest limits

## The problem

Many primary-school children cannot do the arithmetic expected for their grade. In rural India, ASER 2024 found that only **33.7%** of Std III children can do a 2-digit subtraction with borrowing, and only **30.7%** of Std V children can do a 3-digit by 1-digit division (ASER Centre, *Annual Status of Education Report (Rural) 2024*, national findings).

Remedial approaches such as Teaching at the Right Level work, but they need a trained adult's time for every child.

## The protocol we follow

**Botswana.** Angrist, Bergman and Matsheng, *School's Out: Experimental Evidence on Limiting Learning Loss Using "Low-Tech" in a Pandemic* (IZA Discussion Paper 14009, December 2020; published in *Nature Human Behaviour*, 2022):

- 4,550 phone numbers of families with children in grades 3 to 5.
- A weekly SMS plus a weekly 15 to 20 minute phone call. The facilitator asked the parent to find the child and put the call on speaker.
- Learning was measured by phone with an adapted ASER test, scored 0 to 4 (no operation, addition, subtraction, multiplication, division). Each question had a 2-minute cap, and a problem counted as correct only if the child could explain how they solved it.
- Results for the phone-and-SMS arm: **+0.121 standard deviations** on the average level (p = 0.008) and **31% less innumeracy**. SMS alone had no significant effect.
- Cost: about **$19 per child**.

**Five more countries.** A J-PAL summary (8 May 2023) of Angrist et al., NBER Working Paper 31208, reports that phone tutoring improved learning by **0.33 standard deviations** on average across the replications (Philippines 0.45, Uganda 0.89), at about **$12 per student**.

## How Number Line maps to the protocol

| Trial protocol | Number Line |
|---|---|
| Weekly call to the parent's phone, child on speaker | Outbound call at the family's chosen time; the consent line asks for the speaker |
| Phone-adapted ASER levels 0 to 4 | The same ladder: beginner, adding, taking away, groups of, sharing |
| Adaptive assessment by phone | Placement starts at subtraction and moves up or down, like the ASER walk |
| A problem counts only with an explanation | "How did you work it out?" after a right answer; an explanation that is clearly not the child's own does not count towards placement or a step up |
| 2-minute cap per question | Think timers at 20 s and 50 s, then the tutor moves on at 2 minutes |
| Weekly SMS with a problem | Spoken "problem of the week" in the parent minute |
| 15 to 20 minute calls | 8 to 12 minutes, with a hard cap |

## What we do not claim

- **No trial has tested an automated version.** We do not say Number Line produces the effects above. We say it follows a protocol with trial evidence, and it measures every call so that a partner can test it.
- **Speech recognition on children's voices over a phone line is imperfect.** We designed around it (keypad answers, sound-alike checks, a confirm step, no penalty for "I didn't catch that"), but we have not measured recognition accuracy with real children.
- **The explanation check is a coarse filter.** It accepts any described method and rejects only explanations that are clearly not the child's own. It is not a full assessment of reasoning.
- **The demo learners are fictional,** and no child took part in building or testing it. The demo video will use an adult playing the learner.

## What every call records

From `src/session.mjs` (`summary()`), stored per call and shown on the dashboard:

- level before, placement result, level and step after;
- each problem: operation, step, attempts, slips named by the engine, answered by voice or keypad, early answer, explanation verdict, timed out;
- problems solved, solved on the first try, explanations credited, keypad answers;
- reply times (median and 95th percentile), model calls and their outcome;
- how the call ended (completed, declined, no answer, hangup, time cap).

## How a partner could test it

1. **Pilot (4 weeks):** 30 to 50 families with a school or NGO. Measure call completion, minutes per call, keypad versus voice share, and how often the sound-alike and early-answer paths fire. Listen to a consented sample of calls to measure recognition errors.
2. **Trial:** randomise families to weekly Number Line calls or to an SMS-only arm (the trial's comparison), with the same phone ASER assessment at baseline and after 8 to 12 weeks, scored by people who do not know the arm.
3. **Cost per child:** measured Twilio minutes and model tokens per call, times calls per term, compared with the $12 to $19 per child of human-run calls.

## Cost per call

We do not quote prices we have not measured. Once deployed, the cost of one call is:

```
call minutes x (Twilio voice rate + ConversationRelay rate for the country) + model tokens x model rate
```

The dashboard's session records give minutes and model calls for each call, so the real figure can be read after the first week of calls.
