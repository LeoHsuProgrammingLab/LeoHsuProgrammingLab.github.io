---
layout: page
title: In the News
permalink: /beyond/press/
description: News articles, videos, and forum threads about my basketball years.
nav: false
nav_parent: More
# Hidden on the live site. Preview locally with `bundle exec jekyll serve --unpublished`.
# Delete this line to make the page (and its link on /beyond/) public.
published: false
---
<!-- Entries live in _data/press.yml; add new coverage there. -->
{%- assign total = 0 -%}
{%- for s in site.data.press -%}{%- assign total = total | plus: s.items.size -%}{%- endfor -%}

<p class="press-back"><a href="{{ '/beyond/' | relative_url }}"><i class="fa-solid fa-arrow-left"></i> More</a></p>

### **In the News**

Coverage from my years as a point guard at Changhua Senior High School and as captain of the National Taiwan University varsity team. Titles are kept in the original Chinese; each has a short English summary.

<nav class="press-toc" aria-label="Sections">
{%- for s in site.data.press %}
  <a href="#{{ s.id }}">{{ s.title }} <span>{{ s.items.size }}</span></a>
{%- endfor %}
</nav>

{% for s in site.data.press %}
<section class="press-section" id="{{ s.id }}">
  <h4 class="press-section-title">{{ s.title }}</h4>
  <p class="press-section-sub">{{ s.subtitle }}</p>
  <ol class="press-list">
  {%- for it in s.items %}
    {%- case it.type -%}
      {%- when 'video' -%}{%- assign icon = 'fa-solid fa-play' -%}{%- assign label = 'Video' -%}
      {%- when 'forum' -%}{%- assign icon = 'fa-solid fa-comments' -%}{%- assign label = 'Forum' -%}
      {%- when 'stats' -%}{%- assign icon = 'fa-solid fa-chart-column' -%}{%- assign label = 'Stats' -%}
      {%- else -%}{%- assign icon = 'fa-regular fa-newspaper' -%}{%- assign label = 'Article' -%}
    {%- endcase %}
    <li class="press-item">
      <div class="press-date">{% if it.date and it.date != "" %}{{ it.date }}{% else %}<span class="press-nodate">undated</span>{% endif %}</div>
      <div class="press-body">
        <a class="press-title" href="{{ it.url }}" target="_blank" rel="noopener noreferrer">{{ it.title }}</a>
        <div class="press-meta">
          <span class="press-type press-type-{{ it.type | default: 'article' }}"><i class="{{ icon }}"></i> {{ label }}</span>
          <span class="press-outlet">{{ it.outlet }}</span>
          {%- if it.team %}<span class="press-team" title="Covers the team; I'm not named directly">Team coverage</span>{% endif %}
        </div>
        <p class="press-note">{{ it.note }}</p>
      </div>
    </li>
  {%- endfor %}
  </ol>
</section>
{% endfor %}

<p class="press-footnote">{{ total }} items. Links point to the original publishers; some older pages may have moved or gone offline.</p>
