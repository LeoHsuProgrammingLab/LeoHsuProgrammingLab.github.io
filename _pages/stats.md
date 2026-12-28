---
layout: page
title: Site stats
permalink: /beyond/stats/
description: Visitor statistics for this site.
nav: false
# Not linked from any page, not in the sitemap, and search engines are asked not to list it.
# The page itself is public, like every GitHub Pages page; the numbers stay behind the
# GoatCounter login. Visits to this page are not counted.
sitemap: false
noindex: true
goatcounter: false
---
{% if site.goatcounter_code %}
{% assign dash = "https://" | append: site.goatcounter_code | append: ".goatcounter.com" %}
<p>The numbers are on the GoatCounter dashboard. You need to sign in to see them.</p>

<p><a class="btn btn-primary" href="{{ dash }}" rel="noopener">Open the dashboard</a></p>

<ul>
  <li><a href="{{ dash }}/?filter=/beyond/" rel="noopener">Views of the travel page (/beyond/)</a></li>
  <li><a href="{{ dash }}/?filter=map-" rel="noopener">Travel map use: pinned places, opened galleries and view buttons</a></li>
</ul>

<p>Map events are named <code>map-pin: Texas</code>, <code>map-gallery: Texas</code> and <code>map-view: USA</code>.</p>
{% else %}
<p>Statistics are not set up yet. Set <code>goatcounter_code</code> in <code>_config.yml</code>.</p>
{% endif %}
