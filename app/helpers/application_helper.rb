# encoding: UTF-8
module ApplicationHelper
  def edit_menu_for(component, form, options={omit_cancel: true}, scope=false)
    component = (component.respond_to? :embeddable) ? component.embeddable : component
    capture_haml do
      haml_tag :div, class: 'action_menu' do
        haml_tag :div, class: 'action_menu_header_right', style: "padding: 10px 5px;" do
          haml_tag :ul, {class: 'menu'} do
            haml_tag(:li, {class: 'menu'}) { haml_concat form.submit("Save", {class: "btn-primary"}) }
            haml_tag(:li, {class: 'menu'}) { haml_concat form.submit("Cancel", {class: "btn-primary"}) } unless options[:omit_cancel]
          end
        end
      end
    end
  end

  def name_for_component(component, options={})
    if options[:display_name]
      return options[:display_name]
    end
    name = ''
    unless options[:hide_component_name]
      if component.class.respond_to? :display_name
        name << component.class.display_name
      else
        name << component.class.name.humanize
      end
      if component.respond_to? :display_type
        name = "#{component.display_type} #{name}"
      end
      name << ': '
    end
    default_name = ''
    if component.class.respond_to?(:default_value)
      default_name = component.class.default_value('name')
    end
    name << case
      when component.id.nil? then "(new)"
      when component.name == default_name then ''
      when component.name then component.name
      else ''
    end
  end

  def dom_id_for(component, *optional_prefixes)
    optional_prefixes.flatten!
    optional_prefixes.compact! unless optional_prefixes.empty?
    prefix = ''
    optional_prefixes.each { |p| prefix << "#{p.to_s}_" }
    class_name = component.class.name.underscore
    if component.is_a?(ApplicationRecord)
      id = component.id || Time.now.to_i
    else
      # this will be a temporary id, so it seems unlikely that these type of ids
      # should be really be generated, however there are some parts of the code
      # calling dom_id_for and passing a form object for example
      id = component.object_id
    end
    id_string = id.to_s
    "#{prefix}#{class_name}_#{id_string}"
  end

  def button_tag(value,extra)
    attributes = extra.merge({
      "class" => "button",
      "type" => "button",
      "value" => value})
    capture_haml do
      haml_tag :input, attributes
    end
  end

  # The license text for activity content, shown when a project has no footer text of its own.
  # It is the standard text that projects use in their Copyright/Attribution field (LARA-233).
  def default_footer
    <<-EOF
      <p class="footer-txt">
        This resource is free for non-commercial use under a
        <a href="https://creativecommons.org/licenses/by-nc/4.0/">Creative Commons Attribution-NonCommercial 4.0 International License (CC BY-NC 4.0)</a>.
        When sharing it, please credit: "Resource by the Concord Consortium, licensed under CC BY-NC 4.0."
        Commercial use requires a separate written agreement. For more information, visit
        <a href="https://concord.org/licensing">concord.org/licensing</a> or contact
        <a href="mailto:licensing@concord.org">licensing@concord.org</a>.
      </p>
    EOF
  end

  # Project footer HTML comes from project admins and from imported activities, so it is
  # cleaned before it is shown, as the Activity Player does. These lists add what the
  # stored footers use to the Rails defaults; Rails also cleans the CSS in `style`.
  PROJECT_FOOTER_TAGS = Rails::HTML5::SafeListSanitizer.allowed_tags + %w(center)
  PROJECT_FOOTER_ATTRIBUTES = Rails::HTML5::SafeListSanitizer.allowed_attributes + %w(id rel style target)

  # Uses the same fields as the Activity Player footer: when a project has copyright or
  # collaborators text, that text is shown and the older `footer` field is not.
  # The `footer-txt` class gives the text the dark color that the runtime footer styles
  # expect. It is a div because the stored text already has its own <p> tags.
  def project_footer
    return if @page # don't display footers when running on a page.
    return default_footer unless @project
    if @project.copyright.present? || @project.collaborators.present?
      text = [@project.copyright, @project.collaborators].select(&:present?).map { |html| sanitize_project_footer(html) }.join("\n")
      return %(<div class="footer-txt">#{text}</div>)
    end
    return default_footer if @project.footer.blank?
    return sanitize_project_footer(@project.footer)
  end

  def sanitize_project_footer(html)
    sanitize(html, tags: PROJECT_FOOTER_TAGS, attributes: PROJECT_FOOTER_ATTRIBUTES)
  end

  # The footer of the authoring site's own pages (the application and wide layouts).
  def site_footer_license
    <<-EOF.html_safe
      Copyright © #{Date.today.year} <a href="https://concord.org/" title="The Concord Consortium">The Concord Consortium</a>.
      Activity content is free for non-commercial use under a
      <a href="https://creativecommons.org/licenses/by-nc/4.0/">Creative Commons Attribution-NonCommercial 4.0 International License (CC BY-NC 4.0)</a>.
      Commercial use requires a separate written agreement. For more information, visit
      <a href="https://concord.org/licensing">concord.org/licensing</a> or contact
      <a href="mailto:licensing@concord.org">licensing@concord.org</a>.
      The software is licensed under
      <a href="http://opensource.org/licenses/BSD-2-Clause" title="Simplified BSD License">Simplified BSD</a>,
      <a href="http://opensource.org/licenses/MIT" title="MIT License">MIT</a> or
      <a href="http://opensource.org/licenses/Apache-2.0" title="Apache 2.0 License">Apache 2.0</a> licenses.
    EOF
  end

  def time_to_complete(min)
    results = <<-EOF
      <span class='time_to_complete'>
        #{t("TIME_TO_COMPLETE")}
        <span class='time_estimate'>
          <span class='minutes_to_complete'>#{min}</span>
          <span class='minutes_text'>#{t("MINUTES")}</span>
        </span>
      </span>
    EOF
    results.html_safe
  end

  # Inserts TinyMCE text editor that edits given property (text property).
  # If :editable_header and :header_prop options are provided, the header will be editable too.
  # Otherwise, :header option can be used to use constant header / title
  def text_editor (object, property, options={})
    update_url = options.delete(:update_url) || url_for(object)
    id = "text-editor-#{property}-#{object.class.to_s.underscore}-#{object.id}"
    text_prop_name = "#{object.class.to_s.underscore}[#{property}]"
    text_value = object.send(property)
    header_prop_name = options[:header_prop] ? "#{object.class.to_s.underscore}[#{options[:header_prop]}]" : "non-editable-header"
    header_value =  options[:header_prop] ? object.send(options[:header_prop]) : nil
    %{
      <div id="#{id}"></div>
      <script type="text/javascript">
        (function() {
          var props = {
            data: {
              "#{text_prop_name}": #{text_value.to_json},
              "#{header_prop_name}": #{(header_value ? header_value : options[:header]).to_json},
            },
            updateUrl: "#{update_url}",
            textPropName: "#{text_prop_name}",
            headerPropName: "#{header_prop_name}",
            editableHeader: #{options[:editable_header] || false}
          };
          TextEditor = React.createElement(modulejs.require('components/authoring/text_editor'), props);
          ReactDOM.render(TextEditor, $("##{id}")[0]);
        }());
      </script>
    }.html_safe
  end

  # Inserts a simple text field that let users edit given property (text property).
  def editable_field (object, property, options={})
    update_url = options.delete(:update_url) || url_for(object)
    id = "text-editor-#{property}-#{object.class.to_s.underscore}-#{object.id}"
    prop_name = "#{object.class.to_s.underscore}[#{property}]"
    value = object.send(property)
    %{
      <span id="#{id}"></span>
      <script type="text/javascript">
        (function() {
          var props = {
            data: {
              "#{prop_name}": #{value.to_json}
            },
            updateUrl: "#{update_url}",
            propName: "#{prop_name}",
            placeholder: "#{options[:placeholder]}"
          };
          EditableField = React.createElement(modulejs.require('components/authoring/editable_field'), props);
          ReactDOM.render(EditableField, $("##{id}")[0]);
        }());
      </script>
    }.html_safe
  end

  # The default is hardcoded, here, in place, for the time being. If and
  # when the functionality is extended, the white-list could be located in
  # a more reasonable location in the code-base.
  def default_param_whitelist
    ["mode"]
  end

  # adds "show_index" to the default whitelisted parameters for sequences
  def sequence_param_whitelist
    default_param_whitelist << "show_index"
  end

  def teacher_content
    params['mode'] == 'teacher-edition'
  end

  def append_white_list_params(url_or_path, whitelist=default_param_whitelist)
    # Construct query string from the contents of a url and those parameters
    # that are whitelisted, passing through all the ones in the current url and
    # those in the whitelist that are in the current params.
    #
    # eg:
    #      url_or_path                   => url://localhost/activites/2/?foo=xx
    #      whitelist                     => [:foo, :bar])
    #      params (from the fails route) => {foo:'xx', bar:'yy', bam:'zz', activity:2}
    #
    # yields:
    #      `?foo=xx&bar=yy` (activity and bam are missing)

    # If `params` is an instance of `ActionController::Parameters`, use `permit`
    current_params = if params.is_a?(ActionController::Parameters)
      params.permit(whitelist).to_h
    else
      params.slice(*whitelist)
    end

    if current_params.any?
      parsed_url = URI.parse(url_or_path)
      parsed_url_params = Rack::Utils.parse_nested_query(parsed_url.query || '')
      parsed_url.query = current_params.merge(parsed_url_params).to_query
      parsed_url.to_s
    else
      url_or_path
    end
  end

  def svg_icon(path)
    File.open("#{Rails.root}/app#{path}") do |file|
      raw file.read
    end
  end
end
