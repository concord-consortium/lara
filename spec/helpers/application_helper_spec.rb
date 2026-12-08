require "spec_helper"

describe ApplicationHelper do

  describe "#append_white_list_params" do
    let(:url) { "/foo?bar=1" }

    describe "without params" do
      let(:params) { {} }

      describe "without query string" do

        describe "without protocol" do
          let(:url) { "/foo" }
          it "should return the passed url if there are no current params" do
            expect(append_white_list_params(url)).to eql(url)
          end

          describe "with query string" do
            let(:url) { "/foo?bar=1" }
            it "should return the passed url if there are no current params" do
              expect(append_white_list_params(url)).to eql(url)
            end
          end
        end

        describe "with protocol" do
          let(:url) { "http://example.com/foo" }
          it "should return the passed url if there are no current params" do
            expect(append_white_list_params(url)).to eql(url)
          end

          describe "with query string" do
            let(:url) { "http://example.com/foo?bar=1" }
            it "should return the passed url if there are no current params" do
              expect(append_white_list_params(url)).to eql(url)
            end
          end
        end
      end
    end

    describe "with params" do
      let(:params) { {"mode" => "teacher-edition", "foo" => "bar", "baz" => "boom"} }

      describe "with query param without a value" do
        let(:url) { "/foo?bar" }
        # This is documenting broken behavior, however this case should not cause problems
        # in practice
        it "adds a '=' to the url and the whitelisted params" do
          expect(append_white_list_params(url)).to eql("/foo?bar=&mode=teacher-edition")
        end
      end

      it "should return the passed url plus append the current default whitelist params" do
        expect(append_white_list_params(url)).to eql("/foo?bar=1&mode=teacher-edition")
      end

      describe "with a url that already contain a whitelisted param" do
        let(:url) { "/foo?bar=1&mode=teacher-edition" }

        it "should not duplicate query params that match whitelist parameters" do
          expect(append_white_list_params(url)).to eql("/foo?bar=1&mode=teacher-edition")
        end
      end

      it "should return the passed url plus append the current passed whitelist params" do
        expect(append_white_list_params(url, ["baz"])).to eql("/foo?bar=1&baz=boom")
      end

      it "should return the passed url when the whitelist params is empty" do
        expect(append_white_list_params(url, [])).to eql(url)
      end

      it "should return the passed url when the whitelist params does not intersect" do
        expect(append_white_list_params(url, ["bing"])).to eql(url)
      end

      describe "with query string that includes escaped characters" do
        let(:domain) { "https://example.com" }
        let(:query_param_1) { "server=https%3A%2F%2Fexample.com%2Flatest%3Fmode%3Dsomething%26test" }
        let(:query_param_2) { "scaling=true" }
        let(:url) { "#{domain}?#{query_param_1}&#{query_param_2}" }
        # the code seems to order the parameters alphabetically
        let(:result) { "#{domain}?mode=teacher-edition&#{query_param_2}&#{query_param_1}" }
        it "should return the url plus the whitelisted params" do
          expect(append_white_list_params(url)).to eql(result)
        end
      end
    end
  end

  describe "#default_footer" do
    it "uses the CC BY-NC 4.0 license text, not CC BY" do
      expect(helper.default_footer).to include("https://creativecommons.org/licenses/by-nc/4.0/")
      expect(helper.default_footer).to include("Commercial use requires a separate written agreement.")
      expect(helper.default_footer).not_to include("licenses/by/4.0")
    end
  end

  describe "#project_footer" do
    let(:project) { Project.new(footer: "<p>Legacy footer</p>", copyright: nil, collaborators: nil) }

    before(:each) { assign(:project, project) }

    it "returns nothing when running on a page" do
      assign(:page, double("page"))
      expect(helper.project_footer).to be_nil
    end

    it "returns the default footer when there is no project" do
      assign(:project, nil)
      expect(helper.project_footer).to eq(helper.default_footer)
    end

    it "returns the default footer when the project has no footer text" do
      project.footer = ""
      expect(helper.project_footer).to eq(helper.default_footer)
    end

    it "returns the legacy footer when the project has no copyright or collaborators text" do
      expect(helper.project_footer).to eq("<p>Legacy footer</p>")
    end

    it "returns the copyright and collaborators text, not the legacy footer, when either is set" do
      project.copyright = "<p>Copyright text</p>"
      project.collaborators = "<p>Funding text</p>"
      expect(helper.project_footer).to eq(%(<div class="footer-txt"><p>Copyright text</p>\n<p>Funding text</p></div>))
    end

    it "returns only the copyright text when there is no collaborators text" do
      project.copyright = "<p>Copyright text</p>"
      expect(helper.project_footer).to eq(%(<div class="footer-txt"><p>Copyright text</p></div>))
    end

    it "returns only the collaborators text when there is no copyright text" do
      project.collaborators = "<p>Funding text</p>"
      expect(helper.project_footer).to eq(%(<div class="footer-txt"><p>Funding text</p></div>))
    end

    it "removes scripts and event handlers from the copyright and collaborators text" do
      project.copyright = %(<p>Copyright</p><script>alert(1)</script>)
      project.collaborators = %(<img src="x" onerror="alert(1)">)
      footer = helper.project_footer
      expect(footer).not_to include("<script")
      expect(footer).not_to include("onerror")
      expect(footer).to include(%(<img src="x">))
    end

    it "removes scripts and event handlers from the legacy footer" do
      project.footer = %(<p onclick="alert(1)">Legacy</p><script>alert(1)</script>)
      expect(helper.project_footer).to eq("<p>Legacy</p>alert(1)")
    end

    it "keeps the links, styles and images that stored footers use" do
      project.copyright = %(<center><a href="https://concord.org" target="_blank" rel="noopener" style="color: red;">CC</a></center>) +
                          %(<div id="logos"><img src="https://example.com/logo.png" width="100" height="50" alt="Logo"></div>)
      footer = helper.project_footer
      expect(footer).to include(%(<center><a href="https://concord.org" target="_blank" rel="noopener" style="color:red;">CC</a></center>))
      expect(footer).to include(%(<div id="logos"><img src="https://example.com/logo.png" width="100" height="50" alt="Logo"></div>))
    end
  end

  describe "shared license text" do
    it "is the same in the default footer and the site footer" do
      [helper.default_footer, helper.site_footer_license].each do |footer|
        expect(footer).to include(ApplicationHelper::CC_BY_NC_LICENSE_LINK_HTML)
        expect(footer).to include(ApplicationHelper::COMMERCIAL_USE_HTML)
      end
    end
  end

  describe "#site_footer_license" do
    it "uses the CC BY-NC 4.0 license text and names the software licenses" do
      text = helper.site_footer_license
      expect(text).to include("Copyright © #{Date.today.year}")
      expect(text).to include("https://creativecommons.org/licenses/by-nc/4.0/")
      expect(text).to include("Simplified BSD")
      expect(text).not_to include("licenses/by/4.0")
      expect(text).not_to include("All rights reserved")
    end
  end
end
