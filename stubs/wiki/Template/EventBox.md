{%- assign page_ref = 'Events/' | append: name | replace: 'Events/Events/', 'Events/' -%}
{%- assign event = page_ref | get_page -%}
**[[{{ page_ref }}|{{ event.data.event.name }}]]** on {{ event.data.event.date }}
